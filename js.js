let mode='closed';

function setMode(m){
  mode=m;
  document.getElementById('btn-closed').classList.toggle('active', m==='closed');
  document.getElementById('btn-open').classList.toggle('active', m==='open');
  document.getElementById('closed-fields').style.display = m==='closed' ? 'block':'none';
  document.getElementById('open-fields').style.display = m==='open' ? 'block':'none';
  document.getElementById('legend-air').style.display = m==='closed' ? 'flex':'none';
  stopSimulation();
  draw();
}

function getRho(){
  return parseFloat(document.getElementById('rhoManual').value)||998.2;
}

function getG(){
  return parseFloat(document.getElementById('gravity').value)||9.81;
}

function highlightGravityChip(val){
  document.querySelectorAll('.chip').forEach(btn=>{
    btn.classList.toggle('active', Math.abs(parseFloat(btn.getAttribute('data-g')||NaN)-val)<1e-9);
  });
}

function setGravity(val){
  document.getElementById('gravity').value=val;
  highlightGravityChip(val);
  // recalcula si ya había un resultado en pantalla, para que el cambio de
  // planeta se note al toque en las tarjetas y en la fórmula, no solo en el dibujo.
  if(window.lastResult){ solve(); } else { draw(); }
}

function onGravityInput(){
  const val=parseFloat(document.getElementById('gravity').value);
  highlightGravityChip(isNaN(val)?NaN:val);
  draw();
}

function loadExample(){
  setMode('closed');
  document.getElementById('D').value=50;
  document.getElementById('Htotal').value=75;
  document.getElementById('rhoManual').value=998.2;
  document.getElementById('gravity').value=9.81;
  highlightGravityChip(9.81);
  document.getElementById('pPump').value=175;
  document.getElementById('H1').value=35;
  document.getElementById('p1').value=110;
  draw();
  solve();
}

// ---------- Simulación de llenado (animación) ----------
let animRAF=null;
let animating=false;

function setSimButtonState(running){
  const btn=document.getElementById('btnSimulate');
  if(!btn) return;
  btn.disabled=running;
  btn.textContent = running ? '⏳ Simulando…' : '▶ Simular llenado';
}

function stopSimulation(){
  if(animRAF) cancelAnimationFrame(animRAF);
  animRAF=null;
  animating=false;
  window.animOverrideH=null;
  window.showOverflow=false;
  setSimButtonState(false);
}

function simulate(){
  if(animating) return;

  // Se calcula la altura de inicio (desde los campos actuales) y se fija como
  // override ANTES de (re)calcular el resultado final. Antes, "solve()" se
  // llamaba primero y este dibujaba internamente el estado final (H final),
  // provocando un parpadeo al estado final antes de empezar a animar desde H₁/H₀.
  // Fijando el override antes, cualquier draw() intermedio respeta la altura inicial.
  let startH;
  if(mode==='closed'){
    const H1val=parseFloat(document.getElementById('H1').value);
    startH=isNaN(H1val)?0:Math.max(0,H1val);
  } else {
    const H0val=parseFloat(document.getElementById('H0').value);
    startH=isNaN(H0val)?0:Math.max(0,H0val);
  }
  window.showOverflow=false;
  window.animOverrideH=startH;

  const lastResult=computeAndStoreResult(); // calcula y deja el resultado final en window.lastResult (y ya muestra alertas de error si las hay)
  if(!lastResult || !lastResult.result || lastResult.result.error){
    window.animOverrideH=null;
    draw();
    return;
  }
  draw(); // muestra explícitamente el estado inicial (H₁ u H₀) antes de animar

  const {Htotal,result}=lastResult;
  const willOverflow=!!result.overflow;
  const targetH=willOverflow?Htotal:Math.min(result.H,Htotal);

  if(Math.abs(targetH-startH)<1e-6){
    // ya está en el nivel final: no hace falta animar, solo mostrar el efecto si corresponde
    window.animOverrideH=null;
    if(willOverflow){ window.showOverflow=true; }
    draw();
    return;
  }

  animating=true;
  setSimButtonState(true);

  const duration=2600; // ms
  const t0=performance.now();

  function frame(now){
    const t=Math.min(1,(now-t0)/duration);
    const eased=1-Math.pow(1-t,2); // ease-out: sube rápido al inicio, se suaviza al llegar
    window.animOverrideH=startH+(targetH-startH)*eased;
    draw();
    if(t<1){
      animRAF=requestAnimationFrame(frame);
    } else {
      window.animOverrideH=null;
      animating=false;
      setSimButtonState(false);
      if(willOverflow) window.showOverflow=true;
      draw();
    }
  }
  animRAF=requestAnimationFrame(frame);
}

function showAlert(kind,msg){
  document.getElementById('alertWarn').classList.remove('show');
  document.getElementById('alertOk').classList.remove('show');
  if(!msg) return;
  const el=document.getElementById(kind==='warn'?'alertWarn':'alertOk');
  el.textContent=msg;
  el.classList.add('show');
}

function solveClosed(D,Htotal,H1,p1,pPump,rho,g){
  const L1=Htotal-H1;
  if(L1<=0) return {error:'H₁ debe ser menor que la altura total del tanque.'};
  const C=p1*L1;

  // Balance de presión en el fondo: pPump = C/(Htotal-H) + k·H, con k=ρ·g/100000.
  // Multiplicando por (Htotal-H) se obtiene una ecuación cuadrática en H:
  //   k·H² − (pPump + k·Htotal)·H + (pPump·Htotal − C) = 0
  const k=rho*g/100000;
  const A=k;
  const B=-(pPump + k*Htotal);
  const Cc=pPump*Htotal - C;
  const disc=B*B - 4*A*Cc;

  if(disc<0){
    return {error:'La bomba nunca alcanza la presión de equilibrio: el tanque se llenaría por completo antes de que la bomba se detenga. Aumenta p(bomba) o revisa los datos.'};
  }

  const sqrtDisc=Math.sqrt(disc);
  const Hplus=(-B + sqrtDisc)/(2*A);
  const Hminus=(-B - sqrtDisc)/(2*A);

  // De las dos raíces de la cuadrática, solo una es físicamente válida:
  // la altura de agua debe quedar entre H1 (punto de partida) y Htotal
  // (no puede superar el tanque). La otra raíz es un artefacto matemático
  // sin sentido físico (por ejemplo, muy por encima de Htotal).
  const candidates=[Hplus,Hminus].filter(h=>h>=Math.max(0,H1)-1e-6 && h<=Htotal+1e-6);
  let H;
  if(candidates.length>0){
    H=candidates.reduce((a,b)=>a<b?a:b); // si ambas son válidas, se toma la menor
  } else {
    return {error:'Con estos datos, la presión de la bomba ya se alcanza antes del instante indicado. Revisa H₁ y p₁.'};
  }

  const pAir=C/(Htotal-H);
  return {H, pAir, C, L1, A, B, Cc, disc, Hplus, Hminus};
}

function solveOpen(D,Htotal,pAtm,pPump,rho,g){
  const Hm=(pPump-pAtm)*1000/(rho*g);
  const H=Hm*100;
  if(pPump<pAtm) return {error:'La presión de la bomba debe ser mayor que la presión atmosférica.'};
  if(H>Htotal) return {H, overflow:true};
  return {H};
}

// Revisa todos los campos numéricos relevantes y devuelve el primer error
// encontrado (existencia del cilindro, valores negativos, rangos válidos).
function validateInputs(){
  const D=parseFloat(document.getElementById('D').value);
  const Htotal=parseFloat(document.getElementById('Htotal').value);
  const pPump=parseFloat(document.getElementById('pPump').value);
  const rhoManual=parseFloat(document.getElementById('rhoManual').value);

  if(isNaN(D) || D<=0){
    return {error:'El diámetro D debe ser un número mayor que 0. Con D ≤ 0 no existe un cilindro.'};
  }
  if(isNaN(Htotal) || Htotal<=0){
    return {error:'La altura total H(total) debe ser un número mayor que 0. Con H(total) ≤ 0 no existe un cilindro.'};
  }
  if(isNaN(pPump) || pPump<=0){
    return {error:'La presión de la bomba p(bomba) debe ser un número positivo.'};
  }
  if(isNaN(rhoManual) || rhoManual<=0){
    return {error:'La densidad del fluido ρ debe ser un número positivo.'};
  }
  const gravity=parseFloat(document.getElementById('gravity').value);
  if(isNaN(gravity) || gravity<=0){
    return {error:'La gravedad g debe ser un número positivo (usa, por ejemplo, 9.81 para la Tierra o 1.62 para la Luna).'};
  }

  if(mode==='closed'){
    const H1=parseFloat(document.getElementById('H1').value);
    const p1=parseFloat(document.getElementById('p1').value);
    if(isNaN(H1) || H1<0){
      return {error:'La altura inicial H₁ no puede ser negativa (puede ser 0 si el tanque parte vacío).'};
    }
    if(H1>=Htotal){
      return {error:'H₁ debe ser menor que la altura total del tanque.'};
    }
    if(isNaN(p1) || p1<=0){
      return {error:'La presión inicial del aire p₁ debe ser un número positivo.'};
    }
  } else {
    const pAtm=parseFloat(document.getElementById('pAtm').value);
    if(isNaN(pAtm) || pAtm<=0){
      return {error:'La presión atmosférica p(atm) debe ser un número positivo.'};
    }
  }

  return {ok:true, D, Htotal, pPump, gravity};
}

// Calcula el resultado, lo guarda en window.lastResult y actualiza las
// tarjetas/fórmula. NO toca window.animOverrideH ni llama a draw(), para que
// quien la invoque (solve() o simulate()) controle exactamente qué se dibuja
// y cuándo (evitando parpadeos durante la animación de llenado).
function computeAndStoreResult(){
  const check=validateInputs();
  if(check.error){
    showAlert('warn',check.error);
    document.getElementById('statsGrid').innerHTML='';
    document.getElementById('formulaBox').innerHTML='';
    window.lastResult=null;
    return null;
  }

  const D=check.D, Htotal=check.Htotal, pPump=check.pPump, g=check.gravity;
  const rho=getRho();

  let result;
  if(mode==='closed'){
    const H1=parseFloat(document.getElementById('H1').value);
    const p1=parseFloat(document.getElementById('p1').value);
    result=solveClosed(D,Htotal,H1,p1,pPump,rho,g);
  } else {
    const pAtm=parseFloat(document.getElementById('pAtm').value);
    result=solveOpen(D,Htotal,pAtm,pPump,rho,g);
  }

  if(result.error){
    showAlert('warn',result.error);
    document.getElementById('statsGrid').innerHTML='';
    document.getElementById('formulaBox').innerHTML='';
    window.lastResult=null;
    return null;
  }

  if(result.overflow){
    showAlert('warn','Con estos datos el nivel calculado ('+result.H.toFixed(1)+' cm) supera la altura del tanque: el agua rebalsaría antes de que la bomba llegue al límite.');
  } else {
    showAlert('ok','Cálculo completado. La bomba se detiene cuando el agua alcanza H = '+result.H.toFixed(2)+' cm.');
  }

  const extra = mode==='closed'
    ? {H1:parseFloat(document.getElementById('H1').value), p1:parseFloat(document.getElementById('p1').value)}
    : {pAtm:parseFloat(document.getElementById('pAtm').value)};

  window.lastResult={mode,D,Htotal,pPump,rho,g,result,...extra};
  renderStats();
  renderFormula();
  return window.lastResult;
}

function solve(){
  window.showOverflow=false;
  window.animOverrideH=null;
  computeAndStoreResult();
  draw();
}

// Elige la unidad mas legible para el volumen: en tanques muy pequenos,
// mostrarlo en litros con 2 decimales redondeaba a "0.00 L" y parecia un
// error o un valor vacio. Se usa cm3 (=mL) cuando el volumen es chico.
function formatVolume(volAguaL){
  const volCm3=volAguaL*1000;
  if(volAguaL<1){
    return {value:volCm3.toFixed(2), unit:'cm³'};
  }
  return {value:volAguaL.toFixed(2), unit:'L'};
}

// Si la densidad coincide con la del agua (por defecto 998.2 kg/m3, con
// margen de tolerancia), el líquido se sigue llamando "agua". Si el usuario
// cambió la densidad a otro valor, ya no es agua: se etiqueta como "líquido"
// tanto en el nombre del dato como en el subíndice de su símbolo.
function getSubstanceName(rho){
  return Math.abs(rho-998.2)<5 ? 'agua' : 'líquido';
}

function renderStats(){
  const {mode,D,Htotal,pPump,rho,g,result}=window.lastResult;
  const H=result.H;
  const areaCm2=Math.PI*Math.pow(D/2,2);
  const volAt=h=>formatVolume(areaCm2*Math.max(0,h)/1000);
  const sus=getSubstanceName(rho);

  // En modo abierto, si hay rebalse la altura físicamente alcanzable es
  // H(total) (el agua no puede subir más que el borde del tanque); H (=result.H)
  // es solo el valor teórico que exigiría la presión de la bomba.
  const HcardValue = (mode==='open' && result.overflow) ? Htotal : H;

  // Notación: el marcador de estado (o = inicial, f = final) ya NO va como
  // subíndice pequeño; se escribe a tamaño normal pegado a la letra, y el
  // nombre de la sustancia/variable va aparte entre paréntesis. Ej.:
  // "Hf(agua)" en vez de "H<sub>fagua</sub>". Así queda igual que en el
  // cuadro de "cómo se calculó".
  let cards=[];
  cards.push(['Altura final de '+sus,'Hf('+sus+') = '+HcardValue.toFixed(2),'cm']);

  if(mode==='closed'){
    const H1=parseFloat(document.getElementById('H1').value);
    const H1ok=isNaN(H1)?0:Math.max(0,H1);
    const p1=parseFloat(document.getElementById('p1').value);

    cards.push(['Presión inicial del aire','po(aire) = '+p1.toFixed(2),'kPa']);
    cards.push(['Presión final del aire','pf(aire) = '+result.pAir.toFixed(2),'kPa']);
    cards.push(['Presión de la bomba (objetivo)','p(bomba) = '+pPump.toFixed(2),'kPa']);
    cards.push(['Columna de aire final','Hf(aire) = '+(Htotal-H).toFixed(2),'cm']);
    cards.push(['Densidad usada ('+sus+')','ρ('+sus+') = '+rho.toFixed(1),'kg/m³']);
    cards.push(['Gravedad usada','g = '+g.toFixed(2),'m/s²']);

    const vAguaIni=volAt(H1ok), vAguaFin=volAt(H);
    const vAireIni=volAt(Htotal-H1ok), vAireFin=volAt(Htotal-H);
    cards.push(['Volumen de '+sus+' inicial','Vo('+sus+') = '+vAguaIni.value,vAguaIni.unit]);
    cards.push(['Volumen de '+sus+' final','Vf('+sus+') = '+vAguaFin.value,vAguaFin.unit]);
    cards.push(['Volumen de aire inicial','Vo(aire) = '+vAireIni.value,vAireIni.unit]);
    cards.push(['Volumen de aire final','Vf(aire) = '+vAireFin.value,vAireFin.unit]);
  } else {
    const H0val=parseFloat(document.getElementById('H0').value);
    const H0=isNaN(H0val)?0:Math.max(0,H0val);
    const overflow=!!result.overflow;
    // Con rebalse, la altura físicamente posible es H(total) (el agua no puede
    // superar el borde del tanque); H (result.H) queda solo como el valor
    // teórico que se necesitaría si el tanque fuera más alto.
    const Hreal=overflow?Htotal:H;

    cards.push(['Presión atmosférica (inicial del aire)','po(atm) = '+document.getElementById('pAtm').value,'kPa']);
    cards.push(['Presión de la bomba (objetivo)','p(bomba) = '+pPump.toFixed(2),'kPa']);
    cards.push(['Densidad usada ('+sus+')','ρ('+sus+') = '+rho.toFixed(1),'kg/m³']);
    cards.push(['Gravedad usada','g = '+g.toFixed(2),'m/s²']);

    if(overflow){
      cards.push(['Altura teórica requerida','Hf(teórica) = '+H.toFixed(2),'cm']);
    }

    const vAguaIni=volAt(H0), vAguaFin=volAt(Hreal);
    const vAireIni=volAt(Htotal-H0), vAireFin=volAt(Htotal-Hreal);
    cards.push(['Volumen de '+sus+' inicial','Vo('+sus+') = '+vAguaIni.value,vAguaIni.unit]);
    cards.push(['Volumen de '+sus+' final','Vf('+sus+') = '+vAguaFin.value,vAguaFin.unit]);
    cards.push(['Espacio de aire inicial','Vo(aire) = '+vAireIni.value,vAireIni.unit]);
    cards.push(['Espacio de aire final','Vf(aire) = '+vAireFin.value,vAireFin.unit]);
  }

  document.getElementById('statsGrid').innerHTML = cards.map(c=>
    `<div class="stat"><div class="label">${c[0]}</div><div class="value">${c[1]} <small>${c[2]}</small></div></div>`
  ).join('');
}

// ---------- Fracciones "de 2 filas" para el cuadro de texto ----------
// El cuadro de fórmulas mezcla texto plano con HTML. Una fracción a/b se
// dibuja con solo 2 filas (numerador arriba, denominador abajo, bien
// juntas): la raya divisoria ya no es una fila propia, sino el borde
// inferior del numerador (CSS), como se escribe a mano en el colegio.
function frac(num, den){
  return `<span class="frac"><span class="fnum">${num}</span><span class="fden">${den}</span></span>`;
}
// Une texto normal y fracciones en un mismo renglón (las fracciones ya son
// HTML de 2 filas, así que aquí basta con concatenar todo en una sola línea).
function composeLine(parts){
  return parts.join('');
}

function renderFormula(){
  const {mode,Htotal,pPump,rho,g,result}=window.lastResult;
  let text='';
  if(mode==='closed'){
    const {H1,p1}=window.lastResult;
    const L1=result.L1;
    const H=result.H;
    const Lair=Htotal-H;
    const pAir=result.pAir;
    const pHidro = rho*g*(H/100)/1000; // término ρ·g·H en kPa
    const pFondoCheck = pAir + pHidro;

    const {A:qA,B:qB,Cc:qCc,disc:qDisc,Hplus,Hminus}=result;
    const k=rho*g/100000;
    const HplusOk = Hplus>=Math.max(0,H1)-1e-6 && Hplus<=Htotal+1e-6;
    const HminusOk = Hminus>=Math.max(0,H1)-1e-6 && Hminus<=Htotal+1e-6;

    text =
`Balance de presión en el fondo del tanque:
  P(bomba) = P<sub>f</sub> + ρ·g·H<sub>f</sub>

Datos conocidos en el instante de referencia:
  Ho(agua) = ${H1} cm,   po(aire) = ${p1} kPa,   H(total) = ${Htotal} cm,   ρ = ${rho.toFixed(1)} kg/m³

Paso 1 — columna de aire en ese instante:
  Ho(aire) = H(total) − Ho(agua) = ${Htotal} − ${H1} = ${L1.toFixed(2)} cm

Paso 2 — constante de compresión isotérmica (p·H(aire) = cte.):
  ¿De dónde sale "p·H(aire) = cte."? Por la Ley de Boyle, un gas a temperatura
  constante (proceso isotérmico) cumple p₁·V₁ = p₂·V₂. El volumen de aire es
  V = A·H(aire), con A = área transversal del tanque, que NO cambia. Entonces:
    p₁·A·H(aire)₁ = p₂·A·H(aire)₂
  Como A aparece multiplicando en ambos lados, se cancela y queda:
    p₁·H(aire)₁ = p₂·H(aire)₂  →  el producto p·H(aire) siempre vale lo mismo,
    así que lo llamamos "C" (constante).

  C = po(aire)·Ho(aire) = ${p1} × ${L1.toFixed(2)} = ${result.C.toFixed(1)} kPa·cm

Paso 3 — se reemplaza en el balance de presión, con H(aire) = H(total) − H:
${composeLine(['  p(bomba) = ', frac('C','H(total) − H'), ' + ', frac('ρ·g·H','100000')])}

${composeLine([`  ${pPump} = `, frac(`${result.C.toFixed(1)}`, `${Htotal} − H`), ' + ', frac(`${rho.toFixed(1)} × ${g} × H`, '100000')])}

Paso 4 — despejamos H (nos queda una ecuación de segundo grado):
  En la ecuación del Paso 3, H aparece dos veces: "escondida" abajo de una
  fracción (por el aire) y "sola" multiplicando (por el peso del agua).
  No se puede despejar así nomás, así que primero quitamos la fracción.

  4a) Quitar la fracción: multiplicamos los DOS lados de la ecuación por
      todo lo que está dividiendo, es decir por (H(total) − H). Al hacer
      eso, esa fracción se cancela con su propio denominador:

  p(bomba)·(H(total) − H) = C + ρ·g·H·(H(total) − H)/100000

  4b) Ahora multiplicamos los paréntesis (como en (a−b)·c) y pasamos todos
      los términos a un mismo lado, ordenados por H², por H, y el número
      solo. Queda una ecuación de la forma a·H² + b·H + c = 0 (la misma
      forma que x² + bx + c = 0 que ya conoces):

  k·H² − (p(bomba) + k·H(total))·H + (p(bomba)·H(total) − C) = 0,   donde k = ρ·g/100000

  Los coeficientes, reemplazando los datos:
${composeLine(['  a = k = ', frac(`${rho.toFixed(1)} × ${g}`,'100000'), ` = ${k.toFixed(6)}`])}
  b = −(p(bomba) + k·H(total)) = −(${pPump} + ${k.toFixed(6)} × ${Htotal}) = ${qB.toFixed(4)}
  c = p(bomba)·H(total) − C = ${pPump} × ${Htotal} − ${result.C.toFixed(1)} = ${qCc.toFixed(2)}

  4c) Con a, b y c ya conocidos, aplicamos la fórmula general que se usa
      para resolver cualquier ecuación cuadrática:

${composeLine(['  H = ', frac('−b ± √(b² − 4ac)', '2a')])}

  Primero el interior de la raíz (el discriminante):
  b² − 4ac = (${qB.toFixed(4)})² − 4×${qA.toFixed(6)}×${qCc.toFixed(2)} = ${qDisc.toFixed(4)}
  √(b² − 4ac) = ${Math.sqrt(qDisc).toFixed(4)}

  Y ahora reemplazamos todo en la fórmula:
${composeLine(['  H = ', frac(`${(-qB).toFixed(4)} ± ${Math.sqrt(qDisc).toFixed(4)}`, `2 × ${qA.toFixed(6)}`)])}

  4d) El símbolo "±" da dos posibles soluciones (H⁺ usando "+", H⁻ usando
      "−"). Se calculan ambas y luego se descarta la que no tenga sentido
      físico (H no puede ser negativa ni mayor que el tanque):

  H⁺ = ${Hplus.toFixed(2)} cm   ${HplusOk ? '(sí sirve: está entre 0 y H(total))' : '(no sirve: queda fuera de 0–H(total))'}
  H⁻ = ${Hminus.toFixed(2)} cm   ${HminusOk ? '(sí sirve: está entre 0 y H(total))' : '(no sirve: queda fuera de 0–H(total))'}

  Respuesta: H = ${H.toFixed(2)} cm.

Paso 5 — verificación, reemplazando H en cada término:
  Ho(aire) = H(total) − H = ${Htotal} − ${H.toFixed(2)} = ${Lair.toFixed(2)} cm
${composeLine(['  p(aire) = ', frac('C','Ho(aire)'), ' = ', frac(`${result.C.toFixed(1)}`, `${Lair.toFixed(2)}`), ` = ${pAir.toFixed(2)} kPa`])}
${composeLine(['  ρ·g·H = ', frac(`${rho.toFixed(1)} × ${g} × ${H.toFixed(2)}`,'100000'), ` = ${pHidro.toFixed(2)} kPa`])}
  p(fondo) = p(aire) + ρ·g·H = ${pAir.toFixed(2)} + ${pHidro.toFixed(2)} = ${pFondoCheck.toFixed(2)} kPa ≈ p(bomba) = ${pPump} kPa ✓`;
  } else {
    const {pAtm,Htotal:HtotalOpen}=window.lastResult;
    const H=result.H;
    const factor = rho*g/100000;
    const overflow=!!result.overflow;

    text =
`Tanque sin tapa: el aire sobre el agua está siempre a la presión atmosférica.
  po(atm) = ${pAtm} kPa,   ρ = ${rho.toFixed(1)} kg/m³

Balance de presión en el fondo del tanque:
${composeLine(['  p(bomba) = p(atm) + ', frac('ρ·g·H','100000')])}

${composeLine([`  ${pPump} = ${pAtm} + `, frac(`${rho.toFixed(1)} × ${g} × H`, '100000')])}

Despejando H — pasamos todo lo que no tiene H al otro lado y dividimos entre
lo que multiplica a H:
${composeLine(['  H = ', frac('p(bomba) − p(atm)','ρ·g/100000')])}

${composeLine([`  H = `, frac(`${pPump} − ${pAtm}`, `${rho.toFixed(1)} × ${g}/100000`)])}

${composeLine([`  H = `, frac(`${(pPump-pAtm).toFixed(3)}`, `${factor.toFixed(6)}`)])}

  H = ${H.toFixed(2)} cm`
+ (overflow ?
`

Comparación con el tanque real:
  H(total) = ${HtotalOpen} cm  <  H = ${H.toFixed(2)} cm

Esto significa que, para que la bomba alcance p(bomba) = ${pPump} kPa con el
tanque abierto, se necesitaría una columna de agua de ${H.toFixed(2)} cm, pero
el tanque solo mide ${HtotalOpen} cm de alto. Como el tanque no tiene tapa, el
agua llega al borde (H = ${HtotalOpen} cm) y se derrama (rebalsa) antes de que
la bomba pueda generar esa presión: la bomba nunca se detiene por presión, el
exceso simplemente se desborda por el borde superior.` :
`

Verificación:
${composeLine(['  p(fondo) = p(atm) + ', frac('ρ·g·H','100000'), ` = ${pAtm} + ${(rho*g*H/100000).toFixed(2)} = ${(pAtm+rho*g*H/100000).toFixed(2)} kPa ≈ p(bomba) = ${pPump} kPa ✓`])}`);
  }
  document.getElementById('formulaBox').innerHTML =
    '<div class="title">Cómo se calculó (paso a paso, con los datos ingresados)</div>' + text;
}

// ---------- SVG drawing ----------
// Ángulo de perspectiva fijo (antes era un slider "vista lateral / vista superior").
const FIXED_ANGLE_DEG = 20;

function draw(){
  const el=document.getElementById('alertViz');

  const Draw=parseFloat(document.getElementById('D').value);
  const HtotalRaw=parseFloat(document.getElementById('Htotal').value);

  // Sin D y H(total) positivos no existe un cilindro: no se dibuja nada y se avisa.
  if(isNaN(Draw) || isNaN(HtotalRaw) || Draw<=0 || HtotalRaw<=0){
    el.textContent = 'No es posible dibujar el tanque: D y H(total) deben ser números mayores que 0 (de lo contrario no existe un cilindro).';
    el.classList.add('show');
    document.getElementById('svgHost').innerHTML =
      '<div style="padding:60px 20px;text-align:center;color:#8A3A22;font-family:\'IBM Plex Sans\',sans-serif;font-size:13.5px;">⚠ Cilindro no válido con los datos actuales.</div>';
    return;
  }
  el.classList.remove('show');

  const D=Draw, Htotal=HtotalRaw;
  const angleRad=FIXED_ANGLE_DEG*Math.PI/180;

  let H=null, hasResult=false;
  if(window.animOverrideH!=null){
    // Hay una animación de llenado en curso: prevalece sobre cualquier otro valor.
    H=Math.min(window.animOverrideH, Htotal);
    hasResult = !!(window.lastResult && window.lastResult.result && !window.lastResult.result.error);
  } else if(window.lastResult && window.lastResult.result && !window.lastResult.result.error){
    H=Math.min(window.lastResult.result.H, Htotal);
    hasResult=true;
  } else {
    const H1val=parseFloat(document.getElementById('H1').value);
    const H0val=parseFloat(document.getElementById('H0').value);
    // OJO: no usar "H1val || Htotal*0.4", porque H1 = 0 es un valor válido
    // (tanque inicialmente vacío) y en JS "0 || x" evalúa a x, no a 0.
    H = mode==='closed'
      ? (isNaN(H1val) ? Htotal*0.4 : H1val)
      : (isNaN(H0val) ? Htotal*0.3 : H0val);
  }

  const svgW=460, svgH=480;

  // Escala única para D y H(total): así la figura respeta las proporciones
  // reales del tanque (antes rx dependía de un aspecto recortado a mano y
  // la forma "saltaba" de manera poco intuitiva al cambiar el diámetro).
  const maxRx=150, minRx=30;
  const maxTankH=340, minTankH=60;
  let scale=Math.min(maxRx/(D/2), maxTankH/Htotal);
  let rx=(D/2)*scale;
  let tankH=Htotal*scale;
  if(rx<minRx){ scale=minRx/(D/2); rx=minRx; tankH=Htotal*scale; }
  if(tankH<minTankH){ scale=minTankH/Htotal; tankH=minTankH; rx=(D/2)*scale; }
  rx=Math.min(rx,165);
  tankH=Math.min(tankH,380);

  const topY=Math.max(65,(svgH-tankH)/2);
  const bottomY=topY+tankH;
  const ry=Math.max(10, rx*Math.sin(angleRad));
  const cx=svgW/2;

  const waterFrac=Math.max(0,Math.min(1,H/Htotal));
  const waterTopY=bottomY - tankH*waterFrac;

  const isClosed = mode==='closed';

  let svg = `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="480" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<defs>
    <linearGradient id="waterGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#4FA3C4"/>
      <stop offset="100%" stop-color="#0B3C5D"/>
    </linearGradient>
    <linearGradient id="airGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F0C177"/>
      <stop offset="100%" stop-color="#DE9B3C"/>
    </linearGradient>
  </defs>`;

  // side walls
  svg += `<line x1="${cx-rx}" y1="${topY}" x2="${cx-rx}" y2="${bottomY}" stroke="#16263B" stroke-width="2.5"/>`;
  svg += `<line x1="${cx+rx}" y1="${topY}" x2="${cx+rx}" y2="${bottomY}" stroke="#16263B" stroke-width="2.5"/>`;

  // bottom cap
  svg += `<ellipse cx="${cx}" cy="${bottomY}" rx="${rx}" ry="${ry}" fill="#D9E3E7" stroke="#16263B" stroke-width="2.5"/>`;

  // air region (closed only) fills from topY to waterTopY
  if(isClosed){
    svg += `<rect x="${cx-rx}" y="${topY}" width="${rx*2}" height="${Math.max(0,waterTopY-topY)}" fill="url(#airGrad)" opacity="0.85"/>`;

    // Presión del aire "en vivo": util sobre todo durante la animacion de llenado,
    // ya que el aire atrapado se va comprimiendo (p·L = cte.) a medida que sube el agua.
    if(window.lastResult && window.lastResult.result && window.lastResult.result.C){
      const C=window.lastResult.result.C;
      const Lair=Htotal-H;
      if(Lair>1e-6 && (waterTopY-topY)>16){
        const pAirNow=C/Lair;
        svg += `<text x="${cx}" y="${(topY+waterTopY)/2+4}" text-anchor="middle" font-family="IBM Plex Mono" font-size="12" font-weight="600" fill="#8A5A1E">p(aire) ≈ ${pAirNow.toFixed(1)} kPa</text>`;
      }
    }
  }

  // water body
  svg += `<rect x="${cx-rx}" y="${waterTopY}" width="${rx*2}" height="${Math.max(0,bottomY-waterTopY)}" fill="url(#waterGrad)"/>`;
  // water surface ellipse
  svg += `<ellipse cx="${cx}" cy="${waterTopY}" rx="${rx}" ry="${ry}" fill="#3E8FB0" stroke="#0B3C5D" stroke-width="1.5"/>`;
  // bottom cap redraw edge over water
  svg += `<path d="M ${cx-rx} ${bottomY} A ${rx} ${ry} 0 0 0 ${cx+rx} ${bottomY}" fill="none" stroke="#16263B" stroke-width="2.5"/>`;

  // top cap: closed = solid lid, open = dashed rim
  if(isClosed){
    svg += `<ellipse cx="${cx}" cy="${topY}" rx="${rx}" ry="${ry}" fill="#E9EEF0" stroke="#16263B" stroke-width="2.5"/>`;
  } else {
    svg += `<ellipse cx="${cx}" cy="${topY}" rx="${rx}" ry="${ry}" fill="none" stroke="#16263B" stroke-width="2.5" stroke-dasharray="6,5"/>`;
    // atmosphere arrows
    for(let i=-1;i<=1;i++){
      const ax=cx+i*rx*0.5;
      svg += `<line x1="${ax}" y1="${topY-32}" x2="${ax}" y2="${topY-8}" stroke="#8797A6" stroke-width="2" marker-end="url(#arrow)"/>`;
    }
    svg += `<defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#8797A6"/></marker></defs>`;
    svg += `<text x="${cx}" y="${topY-38}" text-anchor="middle" font-family="IBM Plex Mono" font-size="11" fill="#8797A6">p(atm)</text>`;

    // Rebalse: el agua llego al borde del tanque abierto y sigue entrando por la bomba.
    if(window.showOverflow){
      svg += `<text x="${cx}" y="${topY-58}" text-anchor="middle" font-family="IBM Plex Sans" font-size="13" font-weight="700" fill="#C1502E">¡Rebalse! El agua se derrama por el borde</text>`;
      const dropXs=[cx-rx*0.6, cx, cx+rx*0.6];
      dropXs.forEach((dx,i)=>{
        const delay=(i*0.35).toFixed(2);
        svg += `<circle cx="${dx}" cy="${topY}" r="4.5" fill="#1F6E8C">
          <animate attributeName="cy" values="${topY};${topY+55}" dur="1.1s" begin="${delay}s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0.9;0" dur="1.1s" begin="${delay}s" repeatCount="indefinite"/>
        </circle>`;
      });
    }
  }

  // pump arrow at bottom side
  const pumpY=bottomY-14;
  svg += `<line x1="${cx+rx+45}" y1="${pumpY}" x2="${cx+rx+6}" y2="${pumpY}" stroke="#C1502E" stroke-width="4" marker-end="url(#pumpArrow)"/>`;
  svg += `<defs><marker id="pumpArrow" markerWidth="10" markerHeight="10" refX="5" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill="#C1502E"/></marker></defs>`;
  svg += `<text x="${cx+rx+48}" y="${pumpY+4}" font-family="IBM Plex Sans" font-size="12" font-weight="600" fill="#C1502E">Bomba</text>`;

  // dimension: Htotal
  svg += `<line x1="${cx-rx-30}" y1="${topY}" x2="${cx-rx-30}" y2="${bottomY}" stroke="#8797A6" stroke-width="1"/>`;
  svg += `<line x1="${cx-rx-35}" y1="${topY}" x2="${cx-rx-25}" y2="${topY}" stroke="#8797A6" stroke-width="1"/>`;
  svg += `<line x1="${cx-rx-35}" y1="${bottomY}" x2="${cx-rx-25}" y2="${bottomY}" stroke="#8797A6" stroke-width="1"/>`;
  svg += `<text x="${cx-rx-40}" y="${(topY+bottomY)/2}" text-anchor="end" font-family="IBM Plex Mono" font-size="11" fill="#8797A6" transform="rotate(-90 ${cx-rx-40} ${(topY+bottomY)/2})">H(total) = ${Htotal} cm</text>`;

  // dimension: H (water)
  svg += `<line x1="${cx+rx+30}" y1="${waterTopY}" x2="${cx+rx+30}" y2="${bottomY}" stroke="#0B3C5D" stroke-width="1"/>`;
  svg += `<text x="${cx+rx+36}" y="${(waterTopY+bottomY)/2+4}" font-family="IBM Plex Mono" font-size="11" fill="#0B3C5D">H = ${H.toFixed(1)} cm</text>`;

  // D label
  svg += `<text x="${cx}" y="${topY-46}" text-anchor="middle" font-family="IBM Plex Mono" font-size="11" fill="#8797A6">D = ${D} cm</text>`;

  svg += `</svg>`;
  document.getElementById('svgHost').innerHTML = svg;
}

// init
draw();
