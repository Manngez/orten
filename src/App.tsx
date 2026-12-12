import { useCallback,useEffect,useMemo,useRef,useState } from "react";
import Peer,{type DataConnection} from "peerjs";
import { useGame } from "./hooks/useGame";
import GameSetup,{PLAYER_COLORS} from "./components/GameSetup";
import GameBoard from "./components/GameBoard";
import CityInput from "./components/CityInput";
import StatsPanel from "./components/StatsPanel";
import "./camera.css";
import type { Country,GameMode,GameState,NordicCountry } from "./types/game";
import { COUNTRY_META,UNLOCKABLE_COUNTRIES } from "./data/countryCatalog";

type OnlineRole="offline"|"host"|"guest";
type OnlineStatus="idle"|"connecting"|"reconnecting"|"connected"|"error";
type LobbyPlayer={id:string;name:string;connected:boolean;ready:boolean};
type WireGameState=Omit<GameState,"usedCityNames">&{usedCityNames:string[]};
type MoveSubmitResult={success:boolean;message?:string};
type NetworkMessage=
  |{type:"JOIN";id:string;name:string}
  |{type:"READY";playerId:string}
  |{type:"IDENTITY";id:string}
  |{type:"LOBBY";players:LobbyPlayer[];country:Country}
  |{type:"STATE";state:WireGameState}
  |{type:"MOVE";cityName:string;playerId:string}
  |{type:"MOVE_RESULT";playerId:string;success:boolean;message?:string}
  |{type:"EASTER";cityName:string;turnNumber:number}
  |{type:"TIMER";seconds:number}
  |{type:"MUSIC";previewUrl:string;title:string}
  |{type:"PHOTO_REQUEST";playerId:string;dataUrl:string}
  |{type:"PHOTO";playerName:string;dataUrl:string}
  |{type:"LEAVE";playerId:string};

const normalizeCode=(value:string)=>value.trim().toLocaleLowerCase("sv-SE").normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/\s+/g,"-").replace(/[^a-z0-9-]/g,"");
const roomPeerId=(code:string)=>`orten-${normalizeCode(code)}`;
const makeId=()=>`guest-${crypto.randomUUID?.()||Date.now().toString(36)}`;
const toWireState=(state:GameState):WireGameState=>({...state,usedCityNames:[...state.usedCityNames]});
const peerOptions=()=>{
  const iceServers:RTCIceServer[]=[{urls:["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302"]}],turnUrls=(import.meta.env.VITE_TURN_URLS as string|undefined)?.split(",").map(url=>url.trim()).filter(Boolean);
  if(turnUrls?.length)iceServers.push({urls:turnUrls,username:import.meta.env.VITE_TURN_USERNAME as string|undefined,credential:import.meta.env.VITE_TURN_CREDENTIAL as string|undefined});
  return{debug:1,config:{iceServers,iceCandidatePoolSize:4}};
};
const networkError=(type?:string)=>{
  if(!navigator.onLine)return"Ingen internetanslutning. Kontrollera wifi eller mobildata.";
  if(type==="peer-unavailable")return"Rummet hittades inte. Kontrollera rumskoden och att spelledaren är ansluten.";
  if(type==="network"||type==="server-error"||type==="socket-error")return"Nätverksanslutningen misslyckades. Försök igen.";
  if(type==="webrtc")return"En direktanslutning kunde inte skapas. Prova ett annat nätverk eller aktivera TURN-servern.";
  return"Anslutningen misslyckades. Försök igen.";
};

function beep(){
  try{const C=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext,c=new C(),o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);o.frequency.value=520;g.gain.setValueAtTime(.08,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.18);o.start();o.stop(c.currentTime+.18)}catch{}
}

type DevSong={title:string;artist:string};
const DEV_SONGS:DevSong[]=[{title:"Dancing Queen",artist:"ABBA"},{title:"Wake Me Up",artist:"Avicii"},{title:"The Look",artist:"Roxette"},{title:"The Final Countdown",artist:"Europe"},{title:"Dancing on My Own",artist:"Robyn"}];
let remoteAudioElement:HTMLAudioElement|null=null;
async function primeRemoteAudioPlayback(){
  remoteAudioElement??=new Audio();
  remoteAudioElement.src="data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=";
  remoteAudioElement.muted=true;
  try{await remoteAudioElement.play();remoteAudioElement.pause();remoteAudioElement.currentTime=0}catch{}finally{remoteAudioElement.muted=false}
}
function normalizeSong(value:string){return value.toLocaleLowerCase("sv").normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/[^a-z0-9]/g,"")}
type CityEasterEgg={city:string;image:string;alt:string};
const CITY_EASTER_EGGS:Record<string,CityEasterEgg>={
  gavle:{city:"Gävle",image:"gavle.webp",alt:"Gävlebocken bredvid en enorm brandsläckare"},kiruna:{city:"Kiruna",image:"kiruna.webp",alt:"Kiruna kyrka promenerar med en flyttkartong"},mora:{city:"Mora",image:"mora.webp",alt:"Vasaloppsåkare dricker blåbärssoppa ur en jättelik hink"},malmo:{city:"Malmö",image:"malmo.webp",alt:"Zlatan poserar med Turning Torso"},
  umea:{city:"Umeå",image:"umea.webp",alt:"Två björkar i rivaliserande hockeytröjor"},goteborg:{city:"Göteborg",image:"goteborg.webp",alt:"Fiskare drar upp en blå spårvagn ur vattnet"},stockholm:{city:"Stockholm",image:"stockholm.webp",alt:"Kungen åker tunnelbana med kronan över öronen"},falun:{city:"Falun",image:"falun.webp",alt:"Faluns röda trähus och historiska gruvområde"},
  granna:{city:"Gränna",image:"granna.webp",alt:"Grännas färgglada trähus, kullerstensgata och polkagrisar"},sala:{city:"Sala",image:"sala.webp",alt:"Sala med kyrka, äldre stadskvarter och silvergruva"},eskilstuna:{city:"Eskilstuna",image:"eskilstuna.webp",alt:"Eskilstunas industrilandskap med å, broar och tegelbyggnader"},vaxjo:{city:"Växjö",image:"vaxjo.webp",alt:"Växjö med domkyrkans dubbla torn och sjönära stadsmiljö"},bollnas:{city:"Bollnäs",image:"bollnas.webp",alt:"Bollnäs med kyrka, älvlandskap och röda trähus"},
  visby:{city:"Visby",image:"visby.webp",alt:"Medeltida riddare försöker betala parkering med ett guldmynt"},orebro:{city:"Örebro",image:"orebro.webp",alt:"Svampen fungerar som ett enormt paraply"},jukkasjarvi:{city:"Jukkasjärvi",image:"jukkasjarvi.webp",alt:"Hotellgäst värmer ett ishotell med hårtork"},are:{city:"Åre",image:"are.webp",alt:"Skidåkare balanserar en överfull afterski-bricka"},
  bastad:{city:"Båstad",image:"bastad.webp",alt:"Tennisdomare sitter i ett orimligt högt domartorn"},vasteras:{city:"Västerås",image:"vasteras.webp",alt:"En jättelik gurka poserar som superhjälte"},norrkoping:{city:"Norrköping",image:"norrkoping.webp",alt:"Fabriksskorstenar blåser färgglada såpbubblor"},haparanda:{city:"Haparanda",image:"haparanda.webp",alt:"Resenär står mellan Sverige och Finland med två klockor"},
  ystad:{city:"Ystad",image:"ystad.webp",alt:"Detektiv undersöker mysteriet med den försvunna korven"},arboga:{city:"Arboga",image:"arboga.webp",alt:"Medeltida munk skriver protokoll på en modern dator"},uppsala:{city:"Uppsala",image:"uppsala.webp",alt:"Carl von Linné försöker sortera påhittade blommor"},karlstad:{city:"Karlstad",image:"karlstad.webp",alt:"En leende sol håller paraply över en person i ösregn"},
  savar:{city:"Sävar",image:"savar.webp",alt:"En Sävarbo hjälper en förvirrad soldat från 1809 vid kyrkan"},holmsund:{city:"Holmsund",image:"holmsund.webp",alt:"En färjekapten försöker lasta en alldeles för lång timmerstock"},obbola:{city:"Obbola",image:"obbola.webp",alt:"En enorm pappersrulle slingrar sig genom Obbola"},
  burea:{city:"Bureå",image:"burea.webp",alt:"Ett enormt släktträd fyllt med porträtt av Bureätten"},lovanger:{city:"Lövånger",image:"lovanger.webp",alt:"En förvirrad besökare med en väldig nyckelknippa i kyrkstaden"},anaset:{city:"Ånäset",image:"anaset.webp",alt:"Två gigantiska osthyvlar hyvlar en enorm ost"},
  robertsfors:{city:"Robertsfors",image:"robertsfors.webp",alt:"Ett gammalt elektriskt brukslok laddas vid en modern laddstolpe"},bygdea:{city:"Bygdeå",image:"bygdea.webp",alt:"En historisk kyrkbesökare bär ett berg av kaffe och kanelbullar"},gumboda:{city:"Gumboda",image:"gumboda.webp",alt:"Gamla soldater marscherar rakt in i modern linedance på Gumboda Hed"},
  solna:{city:"Solna",image:"solna-strawberry-arena.webp",alt:"Strawberry Arena med en jättelik jordgubbe på taket"},
  vannas:{city:"Vännäs",image:"vannas.webp",alt:"En stressad konduktör försöker hålla reda på alldeles för många tåg"},vindeln:{city:"Vindeln",image:"vindeln.webp",alt:"En kanotist får hjälp genom forsen av en jättelik lax i flytväst"},storlien:{city:"Storlien",image:"storlien.webp",alt:"En skidåkare drar ett orimligt stort lass gränshandel"},
  ostersund:{city:"Östersund",image:"ostersund.webp",alt:"Storsjöodjuret norpar en förvånad turists glass"},taftea:{city:"Täfteå",image:"taftea.webp",alt:"En bonde stoppar en jättelik fotboll med traktorn"},
  sundsvall:{city:"Sundsvall",image:"sundsvall.webp",alt:"En vänlig drake putsar Stenstans fasader"},riksgransen:{city:"Riksgränsen",image:"riksgransen.webp",alt:"Två skidåkare försöker förstå midnattssolen"},hemavan:{city:"Hemavan",image:"hemavan.webp",alt:"Renar med liftkort köar till gondolen"},
  kalmar:{city:"Kalmar",image:"kalmar.webp",alt:"En cyklande riddare väntar vid slottets långsamma vindbrygga"},koping:{city:"Köping",image:"koping.webp",alt:"Scheeles experiment skapar en bubbla som lyfter hans peruk"},kolmarden:{city:"Kolmården",image:"kolmarden.webp",alt:"En nyfiken giraff hälsar på en safari-gondol"},
  london:{city:"London",image:"london.webp",alt:"En vakt balanserar en enorm stapel tekoppar på en dubbeldäckare"},paris:{city:"Paris",image:"paris.webp",alt:"Eiffeltornet används som en jättelik klädhängare"},amsterdam:{city:"Amsterdam",image:"amsterdam.webp",alt:"En cyklist bogserar en hel husbåt"},
  helsingfors:{city:"Helsingfors",image:"helsinki.webp",alt:"Bastubadare väntar på spårvagnen i snön"},helsinki:{city:"Helsingfors",image:"helsinki.webp",alt:"Bastubadare väntar på spårvagnen i snön"},oslo:{city:"Oslo",image:"oslo.webp",alt:"En viking försöker blippa sin sköld på spårvagnen"},berlin:{city:"Berlin",image:"berlin.webp",alt:"En jättelik currywurst bärs genom Brandenburger Tor"},
  wien:{city:"Wien",image:"wien.webp",alt:"En dirigent leder hästdroskor som en orkester"},vienna:{city:"Wien",image:"wien.webp",alt:"En dirigent leder hästdroskor som en orkester"},rom:{city:"Rom",image:"rom.webp",alt:"En gladiator på skoter kontrollerar sitt solur vid rödljuset"},roma:{city:"Rom",image:"rom.webp",alt:"En gladiator på skoter kontrollerar sitt solur vid rödljuset"},rome:{city:"Rom",image:"rom.webp",alt:"En gladiator på skoter kontrollerar sitt solur vid rödljuset"},
  barcelona:{city:"Barcelona",image:"barcelona.webp",alt:"Byggkranar stickar en mosaikhalsduk runt Sagrada Família"},madrid:{city:"Madrid",image:"madrid.webp",alt:"Madrids björn försöker läsa en karta uppe i smultronträdet"},monaco:{city:"Monaco",image:"monaco.webp",alt:"En parkeringsvakt mäter en alldeles för liten parkeringsruta"},
  warszawa:{city:"Warszawa",image:"warszawa.webp",alt:"Warszawas sjöjungfrustaty använder skölden som paraply"},warsaw:{city:"Warszawa",image:"warszawa.webp",alt:"Warszawas sjöjungfrustaty använder skölden som paraply"},kiev:{city:"Kiev",image:"kyiv.webp",alt:"Ett enormt ukrainskt påskägg rullas genom staden"},kyiv:{city:"Kiev",image:"kyiv.webp",alt:"Ett enormt ukrainskt påskägg rullas genom staden"},
  minsk:{city:"Minsk",image:"minsk.webp",alt:"Ett jättelikt biblioteksverk ska få plats i en liten traktor"},moskva:{city:"Moskva",image:"moskva.webp",alt:"En glassförsäljare matchar glasstrutar med Vasilijkatedralens kupoler"},moscow:{city:"Moskva",image:"moskva.webp",alt:"En glassförsäljare matchar glasstrutar med Vasilijkatedralens kupoler"},
  aten:{city:"Aten",image:"aten.webp",alt:"Antika filosofer håller GPS-kartan upp och ner"},athens:{city:"Aten",image:"aten.webp",alt:"Antika filosofer håller GPS-kartan upp och ner"},athina:{city:"Aten",image:"aten.webp",alt:"Antika filosofer håller GPS-kartan upp och ner"},ljubljana:{city:"Ljubljana",image:"ljubljana.webp",alt:"En vänlig drake försöker ta sig över Drakbron"}
};
type AppleTrack={trackId?:number;trackName?:string;artistName?:string;previewUrl?:string;artworkUrl60?:string;trackViewUrl?:string};
function searchAppleWithJsonp(query:string):Promise<AppleTrack[]>{
  return new Promise((resolve,reject)=>{const callback=`ortenApple${Date.now()}${Math.random().toString(36).slice(2)}`,script=document.createElement("script"),timer=window.setTimeout(()=>finish(null),8000),target=window as unknown as Record<string,unknown>;function finish(results:AppleTrack[]|null){window.clearTimeout(timer);script.remove();delete target[callback];results?resolve(results):reject(new Error("Apple-sökningen svarade inte"))}target[callback]=(data:{results?:AppleTrack[]})=>finish(data.results??[]);script.onerror=()=>finish(null);script.src=`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=12&country=SE&callback=${callback}`;document.head.appendChild(script)});
}
async function searchApple(query:string){
  let results:AppleTrack[]=[];
  try{const response=await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=12&country=SE`);if(response.ok)results=((await response.json()) as {results?:AppleTrack[]}).results??[]}catch{results=await searchAppleWithJsonp(query)}
  if(!results.length)results=await searchAppleWithJsonp(query);
  return results.filter(track=>track.previewUrl&&track.trackName&&track.artistName);
}
async function resolveApplePreview(song:DevSong){
  const results=await searchApple(`${song.artist} ${song.title}`);
  const wantedTitle=normalizeSong(song.title),wantedArtist=normalizeSong(song.artist);
  const matches=results.filter(result=>result.previewUrl&&normalizeSong(result.trackName??"").includes(wantedTitle)&&normalizeSong(result.artistName??"").includes(wantedArtist));
  return (matches.find(result=>normalizeSong(result.trackName??"")===wantedTitle)??matches[0])?.previewUrl??null;
}
function playRemotePreview(url:string){remoteAudioElement??=new Audio();remoteAudioElement.src=url;remoteAudioElement.currentTime=0;void remoteAudioElement.play()}

export default function App(){
  const game=useGame(),{state}=game;
  const [stats,setStats]=useState(false),[sound,setSound]=useState(()=>localStorage.getItem("blindkarta_sound")!=="off"),[left,setLeft]=useState(15),[showGameResult,setShowGameResult]=useState(true),[cityHistoryOpen,setCityHistoryOpen]=useState(()=>!window.matchMedia("(max-width: 760px)").matches);
  const [showOnline,setShowOnline]=useState(false),[role,setRole]=useState<OnlineRole>("offline"),[status,setStatus]=useState<OnlineStatus>("idle");
  const [name,setName]=useState(""),[room,setRoom]=useState(""),[error,setError]=useState(""),[playerId,setPlayerId]=useState("");
  const [lobby,setLobby]=useState<LobbyPlayer[]>([]),[onlineMode,setOnlineMode]=useState<GameMode>("classic"),[onlineDuelBreakTarget,setOnlineDuelBreakTarget]=useState(1),[pending,setPending]=useState(false);
  const [onlineCountry,setOnlineCountry]=useState<Country>("sweden");
  const [logoTaps,setLogoTaps]=useState(0),[devMenu,setDevMenu]=useState(false),[devMusicStatus,setDevMusicStatus]=useState(""),[devMusicLoading,setDevMusicLoading]=useState(false);
  const [devSearch,setDevSearch]=useState(""),[devResults,setDevResults]=useState<AppleTrack[]>([]);
  const [nordicMenu,setNordicMenu]=useState(false),[arrivalCountry,setArrivalCountry]=useState<Exclude<NordicCountry,"sweden">|null>(null);
  const [showOrnskoldsvikEgg,setShowOrnskoldsvikEgg]=useState(false),[showSkellefteaPlayer,setShowSkellefteaPlayer]=useState(false),[showStenmark,setShowStenmark]=useState(false),[showFrolundaPlayer,setShowFrolundaPlayer]=useState(false),[showHv71Player,setShowHv71Player]=useState(false);
  const [cityEasterEgg,setCityEasterEgg]=useState<CityEasterEgg|null>(null);
  const [cameraOpen,setCameraOpen]=useState(false),[sharedPhoto,setSharedPhoto]=useState<{dataUrl:string;playerName:string}|null>(null);
  const peerRef=useRef<Peer|null>(null),hostRef=useRef<DataConnection|null>(null),guestsRef=useRef<DataConnection[]>([]),reconnectTimerRef=useRef<number|null>(null),reconnectNowRef=useRef<(()=>void)|null>(null),networkGenerationRef=useRef(0);
  const idsRef=useRef(new Map<DataConnection,string>()),stateRef=useRef(state),lobbyRef=useRef(lobby),placeCityRef=useRef(game.placeCity),countryRef=useRef(onlineCountry),pendingMoveRef=useRef<{resolve:(result:MoveSubmitResult)=>void;timer:number}|null>(null);
  const currentPlayerTapsRef=useRef(0),previousUnlockedRef=useRef(state.unlockedCountries),lastSaikTurnRef=useRef(-1),lastSkellefteaVisualTurnRef=useRef(-1),lastStenmarkTurnRef=useRef(-1),lastFrolundaTurnRef=useRef(-1),lastHv71TurnRef=useRef(-1),lastOrnskoldsvikTurnRef=useRef(-1),lastCityEggTurnRef=useRef(-1),photoTimerRef=useRef<number|null>(null),photoBusyRef=useRef(false);
  stateRef.current=state;lobbyRef.current=lobby;placeCityRef.current=game.placeCity;countryRef.current=onlineCountry;

  const broadcast=useCallback((message:NetworkMessage)=>guestsRef.current.forEach(c=>c.open&&c.send(message)),[]);
  const showPhoto=useCallback((photo:{dataUrl:string;playerName:string})=>{if(photoTimerRef.current!==null)window.clearTimeout(photoTimerRef.current);photoBusyRef.current=true;setSharedPhoto(photo);photoTimerRef.current=window.setTimeout(()=>{setSharedPhoto(null);photoBusyRef.current=false;photoTimerRef.current=null},6000)},[]);
  const finishPendingMove=useCallback((result:MoveSubmitResult)=>{const pendingMove=pendingMoveRef.current;if(pendingMove){window.clearTimeout(pendingMove.timer);pendingMoveRef.current=null;pendingMove.resolve(result)}setPending(false)},[]);
  const triggerNetworkEaster=useCallback((cityName:string,turnNumber:number)=>{
    const city=normalizeSong(cityName);
    if(city==="skelleftea"&&lastSkellefteaVisualTurnRef.current!==turnNumber){lastSkellefteaVisualTurnRef.current=turnNumber;setShowSkellefteaPlayer(true);window.setTimeout(()=>setShowSkellefteaPlayer(false),7000)}
    if(["goteborg","vastrafrolunda"].includes(city)&&lastFrolundaTurnRef.current!==turnNumber){lastFrolundaTurnRef.current=turnNumber;setShowFrolundaPlayer(true);window.setTimeout(()=>setShowFrolundaPlayer(false),7000)}
    if(city==="jonkoping"&&lastHv71TurnRef.current!==turnNumber){lastHv71TurnRef.current=turnNumber;setShowHv71Player(true);window.setTimeout(()=>setShowHv71Player(false),7000)}
    if(city==="tarnaby"&&lastStenmarkTurnRef.current!==turnNumber){lastStenmarkTurnRef.current=turnNumber;setShowStenmark(true);window.setTimeout(()=>setShowStenmark(false),7000)}
    if(city==="ornskoldsvik"&&lastOrnskoldsvikTurnRef.current!==turnNumber){lastOrnskoldsvikTurnRef.current=turnNumber;setShowOrnskoldsvikEgg(true);window.setTimeout(()=>setShowOrnskoldsvikEgg(false),7000)}
    const egg=CITY_EASTER_EGGS[city];if(egg&&lastCityEggTurnRef.current!==turnNumber){lastCityEggTurnRef.current=turnNumber;setCityEasterEgg(egg);window.setTimeout(()=>setCityEasterEgg(current=>current===egg?null:current),7000)}
  },[]);
  const startRoomMusic=async(song:DevSong)=>{if(role!=="host"||devMusicLoading)return;setDevMusicLoading(true);setDevMusicStatus("Hämtar förhandslyssning…");try{const previewUrl=await resolveApplePreview(song);if(!previewUrl){setDevMusicStatus("Ingen förhandslyssning hittades.");return}broadcast({type:"MUSIC",previewUrl,title:`${song.artist} – ${song.title}`});setDevMusicStatus(`Spelar på deltagarnas enheter: ${song.title}`)}catch{setDevMusicStatus("Kunde inte hämta låten. Försök igen.")}finally{setDevMusicLoading(false)}};
  const runDevSearch=async()=>{const query=devSearch.trim();if(!query||devMusicLoading)return;setDevMusicLoading(true);setDevMusicStatus("Söker i Apple Music…");setDevResults([]);try{const results=await searchApple(query),unique=results.filter((track,index,list)=>list.findIndex(other=>(other.trackId&&other.trackId===track.trackId)||(`${other.artistName}-${other.trackName}`===`${track.artistName}-${track.trackName}`))===index).slice(0,5);setDevResults(unique);setDevMusicStatus(unique.length?`${unique.length} låtar hittades.`:"Inga låtar med förhandslyssning hittades.")}catch{setDevMusicStatus("Sökningen misslyckades. Försök igen.")}finally{setDevMusicLoading(false)}};
  const playSearchResult=(track:AppleTrack)=>{if(role!=="host"||!track.previewUrl)return;broadcast({type:"MUSIC",previewUrl:track.previewUrl,title:`${track.artistName} – ${track.trackName}`});setDevMusicStatus(`Spelar på deltagarnas enheter: ${track.trackName}`)};
  const setAndBroadcastLobby=useCallback((next:LobbyPlayer[])=>{lobbyRef.current=next;setLobby(next);broadcast({type:"LOBBY",players:next,country:countryRef.current})},[broadcast]);
  const stopNetwork=useCallback(()=>{networkGenerationRef.current++;if(reconnectTimerRef.current!==null)window.clearTimeout(reconnectTimerRef.current);reconnectTimerRef.current=null;reconnectNowRef.current=null;finishPendingMove({success:false,message:"Anslutningen stängdes. Försök igen."});hostRef.current?.close();hostRef.current=null;guestsRef.current.forEach(c=>c.close());guestsRef.current=[];idsRef.current.clear();peerRef.current?.destroy();peerRef.current=null},[finishPendingMove]);
  const leaveOnline=useCallback(()=>{if(role==="guest"&&hostRef.current?.open)hostRef.current.send({type:"LEAVE",playerId} satisfies NetworkMessage);stopNetwork();setRole("offline");setStatus("idle");setLobby([]);setShowOnline(false);setPending(false);setError("");game.resetGame()},[game,playerId,role,stopNetwork]);

  const attachGuest=useCallback((connection:DataConnection)=>{
    guestsRef.current=[...guestsRef.current,connection];
    connection.on("open",()=>{connection.send({type:"LOBBY",players:lobbyRef.current,country:countryRef.current} satisfies NetworkMessage);connection.send({type:"STATE",state:toWireState(stateRef.current)} satisfies NetworkMessage)});
    connection.on("data",raw=>{
      const message=raw as NetworkMessage;
      if(message.type==="JOIN"&&typeof message.id==="string"&&typeof message.name==="string"){
        idsRef.current.set(connection,message.id);
        const existing=lobbyRef.current.find(p=>p.id===message.id);
        const next=existing?lobbyRef.current.map(p=>p.id===message.id?{...p,name:message.name,connected:true}:p):[...lobbyRef.current,{id:message.id,name:message.name,connected:true,ready:false}];
        setAndBroadcastLobby(next);connection.send({type:"IDENTITY",id:message.id} satisfies NetworkMessage);connection.send({type:"STATE",state:toWireState(stateRef.current)} satisfies NetworkMessage);return;
      }
      const authenticated=idsRef.current.get(connection);
      if(!authenticated)return;
      if(message.type==="MOVE"&&message.playerId===authenticated){
        const current=lobbyRef.current[stateRef.current.currentPlayerIndex]?.id;
        if(current!==authenticated){connection.send({type:"MOVE_RESULT",playerId:authenticated,success:false,message:"Det är inte din tur."} satisfies NetworkMessage);return}
        void (async()=>{let result:MoveSubmitResult;try{result=await placeCityRef.current(message.cityName)}catch{result={success:false,message:"Kunde inte kontrollera orten. Försök igen."}}if(connection.open)connection.send({type:"MOVE_RESULT",playerId:authenticated,success:result.success,...(result.message?{message:result.message}:{})} satisfies NetworkMessage)})();
        return;
      }
      if(message.type==="LEAVE"&&message.playerId===authenticated)setAndBroadcastLobby(lobbyRef.current.map(p=>p.id===authenticated?{...p,connected:false}:p));
      if(message.type==="READY"&&message.playerId===authenticated)setAndBroadcastLobby(lobbyRef.current.map(p=>p.id===authenticated?{...p,connected:true,ready:true}:p));
      if(message.type==="PHOTO_REQUEST"&&message.playerId===authenticated&&!photoBusyRef.current&&typeof message.dataUrl==="string"&&message.dataUrl.startsWith("data:image/jpeg;base64,")&&message.dataUrl.length<=150000){const playerName=lobbyRef.current.find(p=>p.id===authenticated)?.name||"En spelare",photo={dataUrl:message.dataUrl,playerName};showPhoto(photo);broadcast({type:"PHOTO",...photo})}
    });
    const detach=()=>{const id=idsRef.current.get(connection);guestsRef.current=guestsRef.current.filter(c=>c!==connection);idsRef.current.delete(connection);if(id)setAndBroadcastLobby(lobbyRef.current.map(p=>p.id===id?{...p,connected:false,ready:false}:p))};
    connection.on("close",detach);connection.on("error",detach);
  },[broadcast,setAndBroadcastLobby,showPhoto]);

  const createRoom=(autoRetry=0):void=>{
    void primeRemoteAudioPlayback();
    const code=normalizeCode(room);if(!name.trim()||!code){setError("Skriv namn och rumskod.");return}
    stopNetwork();game.resetGame();setRole("host");setPlayerId("host");setStatus(autoRetry?"reconnecting":"connecting");setError("");
    const players=[{id:"host",name:name.trim(),connected:true,ready:true}];setLobby(players);lobbyRef.current=players;
    const generation=networkGenerationRef.current,peer=new Peer(roomPeerId(code),peerOptions());peerRef.current=peer;
    const startupTimer=window.setTimeout(()=>{if(generation!==networkGenerationRef.current||peer.destroyed||peer.open)return;peer.destroy();peerRef.current=null;if(autoRetry<2){setStatus("reconnecting");setError(`Anslutningstjänsten svarar inte. Nytt försök ${autoRetry+1}/2…`);reconnectTimerRef.current=window.setTimeout(()=>createRoom(autoRetry+1),1200);return}setStatus("error");setError("Kunde inte nå nätverkstjänsten inom 8 sekunder. Kontrollera internet och försök igen.")},8000);
    peer.on("open",()=>{window.clearTimeout(startupTimer);if(generation!==networkGenerationRef.current)return;setStatus("connected");setError("")});peer.on("connection",attachGuest);
    peer.on("disconnected",()=>{if(generation!==networkGenerationRef.current||peer.destroyed)return;setStatus("reconnecting");setError("Kontakten med nätverket bröts. Återansluter…");reconnectTimerRef.current=window.setTimeout(()=>{if(!peer.destroyed&&peer.disconnected)peer.reconnect()},1200)});
    peer.on("error",e=>{window.clearTimeout(startupTimer);if(generation!==networkGenerationRef.current)return;setStatus("error");setError(e.type==="unavailable-id"?"Rumskoden används redan.":networkError(e.type))});
  };
  const joinRoom=(autoRetry=0):void=>{
    void primeRemoteAudioPlayback();
    const code=normalizeCode(room);if(!name.trim()||!code){setError("Skriv namn och rumskod.");return}
    stopNetwork();game.resetGame();setRole("guest");setStatus(autoRetry?"reconnecting":"connecting");setError("");
    const id=localStorage.getItem(`orten-player-${code}`)||makeId();localStorage.setItem(`orten-player-${code}`,id);setPlayerId(id);
    const generation=networkGenerationRef.current,peer=new Peer(peerOptions());peerRef.current=peer;let attempts=0,openedOnce=false;
    const startupTimer=window.setTimeout(()=>{if(generation!==networkGenerationRef.current||peer.destroyed||peer.open)return;peer.destroy();peerRef.current=null;if(autoRetry<2){setStatus("reconnecting");setError(`Anslutningstjänsten svarar inte. Nytt försök ${autoRetry+1}/2…`);reconnectTimerRef.current=window.setTimeout(()=>joinRoom(autoRetry+1),1200);return}setStatus("error");setError("Kunde inte nå nätverkstjänsten inom 8 sekunder. Kontrollera internet och försök igen.")},8000);
    const connectToHost=()=>{if(generation!==networkGenerationRef.current||peer.destroyed)return;setStatus(attempts?"reconnecting":"connecting");const connection=peer.connect(roomPeerId(code),{reliable:true,serialization:"json"});hostRef.current=connection;let settled=false;
      const retry=(type?:string)=>{if(settled||generation!==networkGenerationRef.current)return;settled=true;if(attempts>=3){setStatus("error");setError(networkError(type));finishPendingMove({success:false,message:"Anslutningen bröts. Försök igen."});return}attempts++;const delay=Math.min(1000*2**(attempts-1),8000);setStatus("reconnecting");setError(`Anslutningen bröts. Nytt försök om ${Math.ceil(delay/1000)} s…`);reconnectTimerRef.current=window.setTimeout(connectToHost,delay)};
      const connectionTimer=window.setTimeout(()=>{if(settled||connection.open)return;retry(openedOnce?"network":"peer-unavailable");connection.close()},8000);
      connection.on("open",()=>{window.clearTimeout(connectionTimer);settled=false;openedOnce=true;attempts=0;setStatus("connected");setError("");connection.send({type:"JOIN",id,name:name.trim()} satisfies NetworkMessage)});
      connection.on("data",raw=>{const message=raw as NetworkMessage;if(message.type==="LOBBY"){setLobby(message.players);setOnlineCountry(message.country)}if(message.type==="IDENTITY")setPlayerId(message.id);if(message.type==="STATE")game.setRemoteState({...message.state,usedCityNames:new Set(message.state.usedCityNames)});if(message.type==="MOVE_RESULT"&&message.playerId===id)finishPendingMove({success:message.success,...(message.message?{message:message.message}:{})});if(message.type==="EASTER")triggerNetworkEaster(message.cityName,message.turnNumber);if(message.type==="TIMER")setLeft(message.seconds);if(message.type==="MUSIC"&&typeof message.previewUrl==="string"&&localStorage.getItem("blindkarta_sound")!=="off")playRemotePreview(message.previewUrl);if(message.type==="PHOTO"&&typeof message.dataUrl==="string"&&message.dataUrl.startsWith("data:image/jpeg;base64,")&&message.dataUrl.length<180000)showPhoto({dataUrl:message.dataUrl,playerName:message.playerName})});
      connection.on("close",()=>{window.clearTimeout(connectionTimer);retry(openedOnce?"network":"peer-unavailable")});connection.on("error",error=>{window.clearTimeout(connectionTimer);retry((error as {type?:string}).type)});
    };
    reconnectNowRef.current=connectToHost;
    peer.on("open",()=>{window.clearTimeout(startupTimer);connectToHost()});peer.on("disconnected",()=>{if(generation!==networkGenerationRef.current||peer.destroyed)return;setStatus("reconnecting");setError("Kontakten med nätverket bröts. Återansluter…");reconnectTimerRef.current=window.setTimeout(()=>{if(!peer.destroyed&&peer.disconnected)peer.reconnect()},1200)});
    peer.on("error",e=>{window.clearTimeout(startupTimer);if(generation!==networkGenerationRef.current)return;
      // PeerJS reports peer-unavailable both on the Peer and the DataConnection.
      // The connection handler owns retries; treating the Peer event as terminal
      // cancelled the retry flow before a newly created room had propagated.
      if(e.type==="peer-unavailable")return;
      if(!hostRef.current?.open){setStatus("error");setError(networkError(e.type));finishPendingMove({success:false,message:"Anslutningen misslyckades. Försök igen."})}
    });
  };

  useEffect(()=>{const reconnectWhenOnline=()=>{const peer=peerRef.current;if(peer?.disconnected&&!peer.destroyed)peer.reconnect();else if(!hostRef.current?.open)reconnectNowRef.current?.()};window.addEventListener("online",reconnectWhenOnline);return()=>window.removeEventListener("online",reconnectWhenOnline)},[]);
  useEffect(()=>()=>{stopNetwork();if(photoTimerRef.current!==null)window.clearTimeout(photoTimerRef.current)},[stopNetwork]);

  useEffect(()=>{
    const latest=state.placedCities.at(-1);
    if(!latest||normalizeSong(latest.city.name)!=="skelleftea"||lastSaikTurnRef.current===latest.turnNumber)return;
    lastSaikTurnRef.current=latest.turnNumber;
    if(role==="guest")return;
    void (async()=>{
      try{
        const tracks=await searchApple("Skellefteå AIK");
        if(!tracks.length)return;
        const track=tracks[Math.floor(Math.random()*tracks.length)];
        if(!track.previewUrl)return;
        const title=`${track.artistName??"Skellefteå AIK"} – ${track.trackName??"Easter egg"}`;
        if(sound)playRemotePreview(track.previewUrl);
        if(role==="host")broadcast({type:"MUSIC",previewUrl:track.previewUrl,title});
      }catch{}
    })();
  },[broadcast,role,sound,state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1);
    if(!latest||normalizeSong(latest.city.name)!=="skelleftea"||lastSkellefteaVisualTurnRef.current===latest.turnNumber)return;
    lastSkellefteaVisualTurnRef.current=latest.turnNumber;setShowSkellefteaPlayer(true);
    const timer=window.setTimeout(()=>setShowSkellefteaPlayer(false),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1),city=latest?normalizeSong(latest.city.name):"";
    if(!latest||!["goteborg","vastra-frolunda","vastrafrolunda"].includes(city)||lastFrolundaTurnRef.current===latest.turnNumber)return;
    lastFrolundaTurnRef.current=latest.turnNumber;setShowFrolundaPlayer(true);
    const timer=window.setTimeout(()=>setShowFrolundaPlayer(false),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1);
    if(!latest||normalizeSong(latest.city.name)!=="jonkoping"||lastHv71TurnRef.current===latest.turnNumber)return;
    lastHv71TurnRef.current=latest.turnNumber;setShowHv71Player(true);
    const timer=window.setTimeout(()=>setShowHv71Player(false),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1);
    if(!latest||normalizeSong(latest.city.name)!=="tarnaby"||lastStenmarkTurnRef.current===latest.turnNumber)return;
    lastStenmarkTurnRef.current=latest.turnNumber;setShowStenmark(true);
    const timer=window.setTimeout(()=>setShowStenmark(false),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1);
    if(!latest||normalizeSong(latest.city.name)!=="ornskoldsvik"||lastOrnskoldsvikTurnRef.current===latest.turnNumber)return;
    lastOrnskoldsvikTurnRef.current=latest.turnNumber;setShowOrnskoldsvikEgg(true);
    const timer=window.setTimeout(()=>setShowOrnskoldsvikEgg(false),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{
    const latest=state.placedCities.at(-1),egg=latest?CITY_EASTER_EGGS[normalizeSong(latest.city.name)]:null;
    if(!latest||!egg||lastCityEggTurnRef.current===latest.turnNumber)return;
    lastCityEggTurnRef.current=latest.turnNumber;setCityEasterEgg(egg);
    const timer=window.setTimeout(()=>setCityEasterEgg(null),7000);
    return()=>window.clearTimeout(timer);
  },[state.placedCities]);
  useEffect(()=>{const latest=state.placedCities.at(-1);if(role==="host"&&latest)broadcast({type:"EASTER",cityName:latest.city.name,turnNumber:latest.turnNumber})},[broadcast,role,state.placedCities]);
  useEffect(()=>{
    if(state.phase==="setup")return;
    window.scrollTo(0,0);
    document.documentElement.scrollTop=0;
    document.body.scrollTop=0;
  },[state.phase]);
  useEffect(()=>{
    if(!nordicMenu)return;
    window.scrollTo(0,0);
    const previous=document.body.style.overflow;
    document.body.style.overflow="hidden";
    return()=>{document.body.style.overflow=previous};
  },[nordicMenu]);
  useEffect(()=>{localStorage.setItem("blindkarta_sound",sound?"on":"off")},[sound]);
  useEffect(()=>{setLeft(15)},[state.currentPlayerIndex,state.phase]);
  useEffect(()=>{if(state.phase==="gameover")setShowGameResult(state.mode==="race"||!state.crossingLines);else setShowGameResult(true)},[state.phase,state.mode,state.crossingLines]);
  useEffect(()=>{if(role!=="host"||status!=="connected")return;broadcast({type:"STATE",state:toWireState(state)})},[broadcast,role,state,status]);
  useEffect(()=>{const added=state.unlockedCountries.find(country=>!previousUnlockedRef.current.includes(country));previousUnlockedRef.current=state.unlockedCountries;if(added&&added!=="sweden"){setArrivalCountry(added);const timer=window.setTimeout(()=>setArrivalCountry(null),10000);return()=>window.clearTimeout(timer)}},[state.unlockedCountries]);
  useEffect(()=>{if(state.phase!=="playing"||state.mode!=="blitz"||role==="guest")return;const t=setInterval(()=>setLeft(v=>{const next=v<=1?15:v-1;if(role==="host")broadcast({type:"TIMER",seconds:next});if(v<=1)game.eliminateOnTimeout();return next}),1000);return()=>clearInterval(t)},[broadcast,game.eliminateOnTimeout,role,state.currentPlayerIndex,state.mode,state.phase]);
  useEffect(()=>()=>stopNetwork(),[stopNetwork]);

  const counts=useMemo(()=>state.players.map((_,i)=>state.placedCities.filter(p=>p.playerIndex===i).length),[state.players,state.placedCities]);
  const currentOnlineId=lobby[state.currentPlayerIndex]?.id;
  const isMyTurn=role==="offline"||currentOnlineId===playerId;
  const currentConnected=role==="offline"||lobby[state.currentPlayerIndex]?.connected===true;
  const submit=async(cityName:string)=>{
    if(role!=="offline"&&normalizeSong(cityName)==="kamera"){
      if(photoBusyRef.current)return{success:false,message:"Vänta tills den aktuella bilden har försvunnit."};
      setCameraOpen(true);return{success:true};
    }
    if(role==="guest"){
      const connection=hostRef.current;
      if(!isMyTurn||pending||!connection?.open)return{success:false,message:"Vänta tills det är din tur."};
      setPending(true);
      return new Promise<MoveSubmitResult>(resolve=>{const timer=window.setTimeout(()=>finishPendingMove({success:false,message:"Spelledaren svarade inte. Försök igen."}),10000);pendingMoveRef.current={resolve,timer};try{connection.send({type:"MOVE",cityName,playerId} satisfies NetworkMessage)}catch{finishPendingMove({success:false,message:"Kunde inte skicka orten. Försök igen."})}});
    }
    const result=await game.placeCity(cityName);if(result.success&&sound)beep();return result;
  };
  const sendCameraPhoto=(dataUrl:string)=>{if(role==="offline"||photoBusyRef.current)return;if(role==="guest"){const connection=hostRef.current;if(connection?.open)connection.send({type:"PHOTO_REQUEST",playerId,dataUrl} satisfies NetworkMessage);return}const photo={dataUrl,playerName:name.trim()||"Spelledaren"};showPhoto(photo);broadcast({type:"PHOTO",...photo})};
  const tapCurrentPlayer=()=>{if(role==="guest")return;currentPlayerTapsRef.current++;if(currentPlayerTapsRef.current<10)return;currentPlayerTapsRef.current=0;setNordicMenu(true)};
  const activateCountry=(country:Exclude<NordicCountry,"sweden">)=>{if(country===state.country||state.unlockedCountries.includes(country))return;const meta=COUNTRY_META[country];if(meta.anthem){if(role==="offline")playRemotePreview(meta.anthem);else broadcast({type:"MUSIC",previewUrl:meta.anthem,title:`${meta.name} – nationalsång`})}game.unlockCountry(country);setNordicMenu(false)};
  const activateAllCountries=()=>{game.unlockCountries(UNLOCKABLE_COUNTRIES);setNordicMenu(false)};

  if(state.phase==="setup"){
    if(showOnline)return <OnlineLobby role={role} status={status} name={name} room={room} error={error} lobby={lobby} mode={onlineMode} duelBreakTarget={onlineDuelBreakTarget} country={onlineCountry} playerId={playerId} onName={setName} onRoom={setRoom} onMode={setOnlineMode} onDuelBreakTarget={setOnlineDuelBreakTarget} onCountry={country=>{setOnlineCountry(country);if(role==="host")broadcast({type:"LOBBY",players:lobbyRef.current,country})}} onCreate={()=>createRoom()} onJoin={()=>joinRoom()} onRetry={role==="host"?()=>createRoom():()=>joinRoom()} onReady={()=>{if(role!=="guest"||!hostRef.current?.open)return;void primeRemoteAudioPlayback().then(()=>hostRef.current?.send({type:"READY",playerId} satisfies NetworkMessage))}} onBack={leaveOnline} onStart={()=>role==="host"&&(onlineMode!=="duel"||lobby.length===2)&&lobby.length>=2&&lobby.every(p=>p.connected&&p.ready)&&game.startGame(lobby.map(p=>p.name),onlineMode,onlineCountry,onlineDuelBreakTarget)}/>;
    return <><GameSetup onStart={game.startGame} onStats={()=>setStats(true)} onOnline={()=>setShowOnline(true)}/>{stats&&<StatsPanel onClose={()=>setStats(false)}/>}</>;
  }

  return <main className="game-shell">
    <header className="topbar"><button className="brand compact brand-secret" onClick={()=>{if(role!=="host")return;const taps=logoTaps+1;setLogoTaps(taps);if(taps>=5){setDevMenu(true);setLogoTaps(0)}}}><span className="brand-mark">O</span><span>KARTKAMP <b>{role==="offline"?"SVERIGE":"ONLINE"}</b></span></button><div className="top-actions">{role!=="offline"&&<span className={`connection-pill ${status}`}>{status==="connected"?`RUM ${room.toUpperCase()}`:status==="error"?"NÄTVERKSFEL":"ÅTERANSLUTER…"}</span>}<span className={`mode-pill ${state.mode}`}>{state.mode==="race"?`POÄNGJAKT · ${state.placedCities.length}/${state.players.length*5}`:state.mode==="blitz"?"BLITZ · 15 S":state.mode==="duel"?`DUELL · ${state.duelBreakTarget} BRYTNING${state.duelBreakTarget===1?"":"AR"}`:"KLASSISK"}</span><button aria-label="Ljud av eller på" onClick={()=>setSound(v=>!v)}>{sound?"♪":"×"}</button><button aria-label="Avsluta match" onClick={()=>confirm("Avsluta matchen?")&&(role==="offline"?game.resetGame():leaveOnline())}>↗</button></div></header>
    <section className="play-layout">
      <aside className="status-panel">
        <div className="turn-label">{state.mode==="race"?`POÄNGJAKTEN · DRAG ${Math.min(state.placedCities.length+1,state.players.length*5)} AV ${state.players.length*5}`:`Tur ${state.placedCities.length+1} · ${game.activeCount} kvar`}</div>
        <div className="mobile-game-summary" aria-label={`Tur ${state.placedCities.length+1}, ${game.currentPlayer} spelar, ${state.placedCities.length} orter valda`}>
          <div className="secret-trigger" onPointerDown={event=>event.preventDefault()} onClick={tapCurrentPlayer}><small>{isMyTurn?"DIN TUR":"NU SPELAR"}</small><b><i style={{background:PLAYER_COLORS[state.currentPlayerIndex]}}/>{game.currentPlayer}</b></div>
          <div><small>TUR</small><strong>{state.placedCities.length+1}</strong></div>
          <div><small>{state.mode==="race"?"POÄNG":"ORTER"}</small><strong>{state.mode==="race"?state.scores[state.currentPlayerIndex]:state.placedCities.length}</strong></div>
          {state.mode==="blitz"&&<div className={`summary-timer ${left<=5?"danger":""}`}><small>TID</small><strong>{left}</strong></div>}
        </div>
        <div className="current-player secret-trigger" onPointerDown={event=>event.preventDefault()} onClick={tapCurrentPlayer}><span style={{background:PLAYER_COLORS[state.currentPlayerIndex]}}>{state.currentPlayerIndex+1}</span><div><small>{isMyTurn?"DIN TUR":"NU SPELAR"}</small><h2>{game.currentPlayer}</h2></div>{state.mode==="blitz"&&<div className={`timer ${left<=5?"danger":""}`}><b>{left}</b><small>SEK</small></div>}</div>
        {state.mode==="blitz"&&<div className="timer-track"><i style={{width:`${left/15*100}%`}}/></div>}
        {!currentConnected&&<p className="connection-warning">Spelet väntar på att {game.currentPlayer} återansluter.</p>}
        <div className="scoreboard">{state.players.map((p,i)=><div key={p} className={`${i===state.currentPlayerIndex?"active":""} ${state.eliminated[i]?"out":""}`}><span style={{background:PLAYER_COLORS[i]}}>{i+1}</span><b>{p}</b><small>{counts[i]} orter</small><strong>{state.mode==="duel"?`${state.breaks[i]||0}/${state.duelBreakTarget} brytningar`:`${state.scores[i]||0} p`}</strong></div>)}</div>
        <section className={`city-history ${cityHistoryOpen?"open":"collapsed"}`}><button className="city-history-title" type="button" aria-expanded={cityHistoryOpen} aria-controls="city-history-list" onClick={()=>setCityHistoryOpen(open=>!open)}><b>VALDA ORTER</b><span>{state.placedCities.length}</span><i aria-hidden="true">⌃</i></button><div id="city-history-list" className="city-history-content">{state.placedCities.length===0?<p>Inga orter valda ännu</p>:<ol>{state.placedCities.map((placed,index)=><li key={`${placed.turnNumber}-${placed.city.name}`} className={index===state.placedCities.length-1?"latest":""}><i style={{background:PLAYER_COLORS[placed.playerIndex]}}/><span>{placed.turnNumber}</span><b>{placed.city.name}</b><small>{state.players[placed.playerIndex]}</small></li>)}</ol>}</div></section>
        <div className="desktop-input"><CityInput country={state.country} unlockedCountries={state.unlockedCountries} usedCityNames={state.usedCityNames} onPlaceCity={submit} disabled={!isMyTurn||pending||!currentConnected}/></div>
        {role!=="guest"&&<button className="undo" disabled={!game.canUndo} onClick={game.undoLastMove}>↶ Ångra senaste drag</button>}
      </aside>
      <section className="map-wrap"><GameBoard state={state}/><div className="map-caption"><span><i/> Senaste ort</span><strong>{state.placedCities.at(-1)?.city.name||"Väntar på första orten"}</strong></div></section>
      <div className="mobile-input"><CityInput country={state.country} unlockedCountries={state.unlockedCountries} usedCityNames={state.usedCityNames} onPlaceCity={submit} disabled={!isMyTurn||pending||!currentConnected}/></div>
    </section>
    {arrivalCountry&&<div className="country-arrival" style={{borderColor:COUNTRY_META[arrivalCountry].color,color:COUNTRY_META[arrivalCountry].color}}>{COUNTRY_META[arrivalCountry].flag} {COUNTRY_META[arrivalCountry].name.toLocaleUpperCase("sv")} ÄR NU UPPLÅST</div>}
    {showSkellefteaPlayer&&<img className="skelleftea-player-egg" src="./skelleftea-player.png" alt="Tecknad Skellefteå AIK-spelare"/>}
    {showFrolundaPlayer&&<img className="skelleftea-player-egg" src="./joel-lundqvist-frolunda.webp" alt="Tecknad Joel Lundqvist i Frölundas matchställ"/>}
    {showHv71Player&&<img className="skelleftea-player-egg" src="./hv71-player.webp" alt="Tecknad HV71-spelare"/>}
    {showStenmark&&<img className="tarnaby-stenmark-egg" src="./tarnaby-stenmark.png" alt="Tecknad Ingemar Stenmark i en slalomsväng"/>}
    {cityEasterEgg&&<div className="city-easter-egg" role="dialog" aria-label={`Hemligt motiv för ${cityEasterEgg.city}`}><button onClick={()=>setCityEasterEgg(null)} aria-label="Stäng">×</button><img src={`./easter-eggs/${cityEasterEgg.image}`} alt={cityEasterEgg.alt}/></div>}
    {showOrnskoldsvikEgg&&<div className="ornskoldsvik-egg" role="dialog" aria-label="Hemligt hockeymotiv"><button onClick={()=>setShowOrnskoldsvikEgg(false)} aria-label="Stäng">×</button><img src="./ornskoldsvik-easter-egg.webp" alt="En sur Modo-spelare går ner i en källare medan en glad Björklöven-spelare går upp"/><div><b>ÖRNSKÖLDSVIK HITTAD</b><span>Olika riktningar i hockeylivet…</span><i/></div></div>}
    {cameraOpen&&<CameraCapture onClose={()=>setCameraOpen(false)} onSend={dataUrl=>{sendCameraPhoto(dataUrl);setCameraOpen(false)}}/>}
    {sharedPhoto&&<div className="shared-photo" role="dialog" aria-label={`Foto från ${sharedPhoto.playerName}`}><button onClick={()=>{if(photoTimerRef.current!==null)window.clearTimeout(photoTimerRef.current);photoBusyRef.current=false;setSharedPhoto(null)}} aria-label="Stäng">×</button><img src={sharedPhoto.dataUrl} alt={`Foto taget av ${sharedPhoto.playerName}`}/><div><b>📸 HÄLSNING FRÅN</b><span>{sharedPhoto.playerName}</span><i/></div></div>}
    {nordicMenu&&<div className="modal-backdrop nordic-secret"><section className="nordic-menu"><p>HEMLIG MENY</p><h2>Aktivera ett land</h2><button disabled={UNLOCKABLE_COUNTRIES.every(country=>state.unlockedCountries.includes(country))} onClick={activateAllCountries}><span>🌍</span><b>Alla länder</b><small>Aktivera alla</small></button>{UNLOCKABLE_COUNTRIES.map(country=>{const meta=COUNTRY_META[country],active=country===state.country||state.unlockedCountries.includes(country);return <button key={country} disabled={active} onClick={()=>activateCountry(country)}><span>{meta.flag}</span><b>{meta.name}</b><small>{active?"Aktiverat":"Lås upp"}</small></button>})}<button className="text-button" onClick={()=>setNordicMenu(false)}>Stäng</button></section></div>}
    {state.lastElimination&&state.phase==="playing"&&<button className="elimination" onClick={game.clearLastElimination}><b>LINJEKORSNING</b><span>{state.mode==="duel"?`${state.players.find(player=>player!==state.lastElimination?.playerName)} tar en brytning`: `${state.lastElimination.playerName} är utslagen`}</span><small>Tryck för att stänga</small></button>}
    {state.phase==="gameover"&&state.mode!=="race"&&state.crossingLines&&!showGameResult&&<div className="crossing-reveal"><b>LINJEKORSNING</b><span>De två röda linjerna korsades här</span><button onClick={()=>setShowGameResult(true)}>Visa resultat →</button></div>}
    {state.phase==="gameover"&&showGameResult&&<div className="modal-backdrop"><section className="result-card"><div className="trophy">★</div><p>MATCHEN ÄR AVGJORD</p><h1>{state.winner}</h1><h2>vinner Kartkamp!</h2><div className="result-scores">{state.players.slice().sort((a,b)=>state.scores[state.players.indexOf(b)]-state.scores[state.players.indexOf(a)]).map(p=>{const i=state.players.indexOf(p);return <div key={p}><span style={{background:PLAYER_COLORS[i]}}>{i+1}</span><b>{p}</b><strong>{state.scores[i]} p</strong></div>})}</div>{state.mode!=="race"&&state.crossingLines&&<button className="show-crossing" onClick={()=>setShowGameResult(false)}>Visa korsningen på kartan</button>}<button className="primary" onClick={role==="offline"?game.resetGame:leaveOnline}>Ny match <span>→</span></button></section></div>}
    {devMenu&&role==="host"&&<div className="dev-menu"><b>UTVECKLARLÄGE · SPELA PÅ DELTAGARNAS MOBILER</b><form className="dev-search" onSubmit={event=>{event.preventDefault();void runDevSearch()}}><input aria-label="Sök artist eller låt" value={devSearch} onChange={event=>setDevSearch(event.target.value)} placeholder="Sök artist eller låt…"/><button disabled={devMusicLoading||!devSearch.trim()} type="submit">Sök</button></form>{devResults.length>0&&<div className="dev-results">{devResults.map((track,index)=><button key={track.trackId??`${track.artistName}-${track.trackName}-${index}`} onClick={()=>playSearchResult(track)}><span>♫</span><span><strong>{track.trackName}</strong><small>{track.artistName}</small></span></button>)}</div>}<em>SNABBVAL</em>{DEV_SONGS.map(song=><button disabled={devMusicLoading} key={`${song.artist}-${song.title}`} onClick={()=>void startRoomMusic(song)}>♫ {song.artist} – {song.title}</button>)}{devMusicStatus&&<small>{devMusicStatus}</small>}<a href="https://music.apple.com/se/search" target="_blank" rel="noreferrer">Förhandslyssning via Apple Music ↗</a><button className="dev-close" onClick={()=>setDevMenu(false)}>Stäng</button></div>}
    {stats&&<StatsPanel onClose={()=>setStats(false)}/>}
  </main>
}

function CameraCapture({onClose,onSend}:{onClose:()=>void;onSend:(dataUrl:string)=>void}){
  const videoRef=useRef<HTMLVideoElement>(null),streamRef=useRef<MediaStream|null>(null);
  const [captured,setCaptured]=useState(""),[cameraError,setCameraError]=useState(""),[loading,setLoading]=useState(true);
  useEffect(()=>{let active=true;void navigator.mediaDevices?.getUserMedia({video:{facingMode:"user",width:{ideal:960},height:{ideal:1280}},audio:false}).then(stream=>{if(!active){stream.getTracks().forEach(track=>track.stop());return}streamRef.current=stream;const video=videoRef.current;if(video){video.srcObject=stream;void video.play()}setLoading(false)}).catch(()=>{if(active){setLoading(false);setCameraError("Kameran kunde inte öppnas. Kontrollera kamerabehörigheten i webbläsaren.")}});return()=>{active=false;streamRef.current?.getTracks().forEach(track=>track.stop())}},[]);
  const takePhoto=()=>{const video=videoRef.current;if(!video?.videoWidth)return;const encode=(maxWidth:number,quality:number)=>{const scale=Math.min(1,maxWidth/video.videoWidth),canvas=document.createElement("canvas");canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);const context=canvas.getContext("2d");if(!context)return"";context.translate(canvas.width,0);context.scale(-1,1);context.drawImage(video,0,0,canvas.width,canvas.height);return canvas.toDataURL("image/jpeg",quality)};const attempts:[[number,number],[number,number],[number,number],[number,number]]=[[360,.5],[300,.42],[240,.35],[180,.28]];let photo="";for(const [width,quality] of attempts){photo=encode(width,quality);if(photo&&photo.length<=150000)break}if(photo&&photo.length<=150000)setCaptured(photo);else setCameraError("Bilden kunde inte komprimeras. Försök ta bilden igen.")};
  return <div className="camera-backdrop" role="dialog" aria-modal="true" aria-label="Ta ett foto"><section className="camera-card"><header><div><b>📸 KAMERA</b><span>Ta en bild som visas för alla spelare</span></div><button onClick={onClose} aria-label="Stäng kameran">×</button></header><div className="camera-view">{cameraError?<p>{cameraError}</p>:captured?<img src={captured} alt="Förhandsvisning av ditt foto"/>:<><video ref={videoRef} playsInline muted/>{loading&&<span>Öppnar kameran…</span>}</>}</div>{cameraError?<button className="camera-secondary" onClick={onClose}>STÄNG</button>:captured?<div className="camera-actions"><button className="camera-secondary" onClick={()=>setCaptured("")}>TA OM</button><button className="camera-send" onClick={()=>onSend(captured)}>SKICKA BILD</button></div>:<div className="camera-actions"><button className="camera-secondary" onClick={onClose}>AVBRYT</button><button className="camera-send" disabled={loading} onClick={takePhoto}>TA BILD</button></div>}<small>Bilden visas i sex sekunder och sparas inte.</small></section></div>
}

function OnlineLobby({role,status,name,room,error,lobby,mode,duelBreakTarget,country,playerId,onName,onRoom,onMode,onDuelBreakTarget,onCountry,onCreate,onJoin,onRetry,onReady,onBack,onStart}:{role:OnlineRole;status:OnlineStatus;name:string;room:string;error:string;lobby:LobbyPlayer[];mode:GameMode;duelBreakTarget:number;country:Country;playerId:string;onName:(v:string)=>void;onRoom:(v:string)=>void;onMode:(v:GameMode)=>void;onDuelBreakTarget:(v:number)=>void;onCountry:(v:Country)=>void;onCreate:()=>void;onJoin:()=>void;onRetry:()=>void;onReady:()=>void;onBack:()=>void;onStart:()=>void}){
  const [settingsOpen,setSettingsOpen]=useState(false),[copied,setCopied]=useState(false);
  const playerCountReady=mode==="duel"?lobby.length===2:lobby.length>=2;
  const ready=playerCountReady&&lobby.every(p=>p.connected&&p.ready),me=lobby.find(p=>p.id===playerId);
  const roomCode=room.toUpperCase();
  const copyRoomCode=async()=>{try{await navigator.clipboard.writeText(roomCode);setCopied(true);window.setTimeout(()=>setCopied(false),1800)}catch{setCopied(false)}};
  if(role==="offline")return <main className="online-shell lobby-shell"><section className="online-card entry-card"><div className="lobby-brand"><span className="brand-mark">O</span><span>KARTKAMP <b>ONLINE</b></span></div><p className="entry-eyebrow">SPELA PÅ FLERA ENHETER</p><h1>Skapa eller anslut</h1><p className="entry-intro">Starta ett nytt spelrum eller gå med i ett rum som någon annan har skapat.</p><div className="entry-fields"><label><span>DITT NAMN</span><input value={name} onChange={e=>onName(e.target.value.slice(0,18))} placeholder="Exempel: Magnus" autoComplete="name"/></label><label><span>RUMSKOD</span><input value={room} onChange={e=>onRoom(e.target.value.slice(0,24))} placeholder="Exempel: fredag" autoCapitalize="characters"/></label></div>{error&&<p className="entry-error">{error}</p>}<div className="entry-actions"><button className="create" onClick={onCreate}><span>＋</span><b>SKAPA RUM</b><small>Bli spelledare</small></button><button className="join" onClick={onJoin}><span>→</span><b>GÅ MED</b><small>Anslut med kod</small></button></div><button className="lobby-leave" onClick={onBack}>← Tillbaka</button></section></main>;
  return <main className="online-shell lobby-shell"><section className={`online-card lobby-card ${role}`}>
    <div className="lobby-brand"><span className="brand-mark">O</span><span>KARTKAMP <b>ONLINE</b></span></div>
    <h1>RUM {roomCode}</h1>
    <div className={`lobby-connection ${status}`}><i/><span>{status==="connected"?(role==="host"?"Du är spelledare":"Ansluten till spelrummet"):status==="error"?"Nätverksfel":status==="reconnecting"?"Återansluter…":"Ansluter…"}</span></div>
    {role==="host"&&<section className="invite-panel"><div><b>BJUD IN SPELARE</b><span>Dela rumskoden: <strong>{roomCode}</strong></span></div><button type="button" onClick={()=>void copyRoomCode()}>{copied?"KOPIERAD ✓":"KOPIERA KOD"}</button></section>}
    <div className="lobby-country"><span>🇸🇪 Sverige</span>{role==="host"&&<button type="button" aria-label="Visa spelinställningar" aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(v=>!v)}>⚙</button>}</div>
    {role==="host"&&settingsOpen&&<section className="lobby-settings" aria-label="Spelinställningar"><b>Spelläge</b><div className="mode-grid compact"><button className={mode==="classic"?"selected":""} onClick={()=>onMode("classic")}>Klassisk</button><button className={mode==="blitz"?"selected blitz":""} onClick={()=>onMode("blitz")}>Blitz · 15 s</button><button className={mode==="duel"?"selected":""} onClick={()=>onMode("duel")}>Duell</button></div>{mode==="duel"&&<div className="section-row duel-target"><span className="section-label">Brytningar för vinst</span><div className="stepper"><button type="button" onClick={()=>onDuelBreakTarget(Math.max(1,duelBreakTarget-1))}>−</button><b>{duelBreakTarget}</b><button type="button" onClick={()=>onDuelBreakTarget(Math.min(5,duelBreakTarget+1))}>+</button></div></div>}<button type="button" className="country-choice selected" onClick={()=>onCountry(country)}>🇸🇪 Sverige</button></section>}
    <section className="lobby-players"><header><b>SPELARE</b><span>{lobby.length}/6</span></header>{lobby.map(p=><div key={p.id}><span className="player-icon">{p.id==="host"?"♛":"●"}</span><b>{p.id===playerId?"Du":p.name}</b><span className={`player-status ${p.connected&&p.ready?"ready":""}`}>{!p.connected?"Frånkopplad":p.ready?"Redo":"Inte redo"}</span></div>)}</section>
    {role==="host"?<><button className="lobby-primary" disabled={!ready} onClick={onStart}>{ready?"STARTA SPELET":mode==="duel"&&lobby.length!==2?"DUELL KRÄVER 2 SPELARE":"VÄNTAR PÅ SPELARE"}</button><p className="lobby-help">{ready?"Alla spelare är redo":"Spelet kan startas när alla är redo"}</p></>:me?.ready?<><div className="lobby-ready-confirm">✓ Du är redo</div><p className="lobby-help">Väntar på att spelledaren startar spelet</p></>:<><button className="lobby-primary" disabled={status!=="connected"} onClick={onReady}>JAG ÄR REDO</button><p className="lobby-help">Spelet startas av spelledaren</p></>}
    {error&&<p className="error">{error}</p>}{status==="error"&&<button className="lobby-retry" onClick={onRetry}>Försök ansluta igen ↻</button>}
    <button className="lobby-leave" onClick={onBack}>{role==="host"?"Stäng spelrummet":"Lämna rummet"}</button>
  </section></main>
}
