import { useState } from "react";
import type { Country, GameMode } from "../types/game";
export const PLAYER_COLORS=["#ffb25a","#79d8c8","#c3a2f7","#ff7c93","#9dd67a","#7fb4ff","#f4d56b","#d5a19a"];

const modes = [
  ["race","Poängjakten","Fem drag var. Längre sträckor ger fler poäng. En korsning kostar 100 poäng.","M3 19V12H7V19ZM10 19V5H14V19ZM17 19V9H21V19Z"],
  ["classic","Sista kvar","Korsar du en linje åker du ut. Den som är kvar sist vinner.","M4 5L8 9L12 3L16 9L20 5L18 17H6ZM7 21H17"],
  ["blitz","Blitz","Som Sista kvar, med 15 sekunder per drag. Tar tiden slut åker du ut.","M14 2L4 14H11L10 22L20 10H13Z"],
  ["duel","Duell","Bygg varsin linje. Korsar du motståndarens linje vinner motståndaren.","M3 4L20 21M21 4L4 21M3 10V4H9M15 4H21V10"]
] as const;

function RouteArt(){
  return <svg className="route-art" viewBox="0 0 360 160" aria-hidden="true">
    <g fill="none" stroke="#66b9ac" opacity=".32">
      {Array.from({length:22},(_,i)=><path key={i} transform={`translate(${i*10-80} ${i*4-55})`} d="M-90 160C84 175 40 56 149 79S211 2 326 -14"/>)}
    </g>
    <path d="M54 119L177 49L232 116L310 29" stroke="#d4fe65" strokeWidth="3" fill="none"/>
    {[[54,119],[177,49],[232,116],[310,29]].map(([x,y])=><g key={x}>
      <circle cx={x} cy={y} r="15" fill="#d4fe6533"/>
      <circle cx={x} cy={y} r="7" fill="#123432" stroke="#d4fe65" strokeWidth="4"/>
    </g>)}
    <g fontSize="13" fill="white" fontWeight="700"><text x="32" y="146">Malmö</text><text x="146" y="25">Örebro</text><text x="207" y="145">Visby</text><text x="265" y="18">Umeå</text></g>
  </svg>
}

export default function GameSetup({onStart,onStats,onOnline}:{onStart:(p:string[],m:GameMode,c:Country,duelBreakTarget?:number)=>void;onStats:()=>void;onOnline:()=>void}){
  const [size,setSize]=useState(2);
  const [names,setNames]=useState<string[]>(Array(8).fill(""));
  const [mode,setMode]=useState<GameMode>("race");
  const count=mode==="duel"?2:size;
  const players=names.slice(0,count).map((n,i)=>n.trim()||`Spelare ${i+1}`);
  const duplicate=new Set(players.map(n=>n.toLocaleLowerCase("sv"))).size!==count;
  const [guide,setGuide]=useState<HTMLDialogElement|null>(null);
  return <main className="atlas">
    <header><b><span>◈</span> KARTKAMP</b><nav><button onClick={()=>guide?.showModal()}>Regler</button><button onClick={onStats}>Statistik</button></nav></header>
    <div className="atlas-grid">
      <section className="atlas-intro">
        <small>SVERIGE · 2–8 SPELARE</small>
        <h1>Hitta orten.<br/><em>Undvik krysset.</em></h1>
        <RouteArt/>
      </section>
      <section className="atlas-card" aria-label="Ny match">
        <h2>Ny match</h2>
        <div className="atlas-modes">{modes.map(([id,title,,path])=>
          <button key={id} aria-pressed={id===mode} onClick={()=>setMode(id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>{title}
          </button>)}</div>
        <p aria-live="polite">{modes.find(m=>m[0]===mode)?.[2]}</p>
        <div className="atlas-count"><b>Spelare</b>
          <button aria-label="Färre spelare" disabled={count<=2} onClick={()=>setSize(size-1)}>−</button>
          <strong>{count}</strong>
          <button aria-label="Fler spelare" disabled={mode==="duel"||count>=8} onClick={()=>setSize(size+1)}>+</button>
        </div>
        <div className="atlas-names">{names.slice(0,count).map((name,i)=>
          <label key={i}><i style={{background:PLAYER_COLORS[i]}}/>
            <input maxLength={18} value={name} placeholder={`Spelare ${i+1}`} aria-label={`Namn på spelare ${i+1}`}
              onChange={event=>setNames(names.map((n,j)=>i===j?event.target.value:n))}/>
          </label>)}</div>
        {duplicate&&<p role="alert">Ge spelarna olika namn.</p>}
        <button className="atlas-start" disabled={duplicate} onClick={()=>onStart(players,mode,"sweden",1)}>Starta match <span>→</span></button>
        <button className="atlas-online" onClick={onOnline}>Spela online med vänner ↗</button>
      </section>
    </div>
    <dialog ref={setGuide} aria-label="Spelregler">
      <h2>Så spelar ni</h2>
      <p>Turas om att skriva en svensk ort. Varje ort får bara användas en gång. Spelet drar en linje från den förra orten till den nya.</p>
      {modes.map(([id,title,help])=><p key={id}><b>{title}</b><br/>{help}</p>)}
      <button className="atlas-start" onClick={()=>guide?.close()}>Tillbaka</button>
    </dialog>
  </main>;
}
