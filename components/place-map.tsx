'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {MapPin,Expand,LocateFixed,Plus,Minus,Search,LoaderCircle} from 'lucide-react';
import {clusterMapPoints} from '@/lib/map-clusters';
import {mapTileConfig} from '@/lib/map-tiles';
import {hasVerifiedCoordinates,type Place} from '@/lib/places';

type MappablePlace = Place & {lat:number;lng:number};

export default function PlaceMap({places,center,selected,hovered,loading,failed,unsupported,onRetry,onShowList,onSelect,onSearchArea}:{places:Place[];center:[number,number];selected:string|null;hovered:string|null;loading:boolean;failed:boolean;unsupported?:boolean;onRetry:()=>void;onShowList:()=>void;onSelect:(p:Place)=>void;onSearchArea:(lat:number,lng:number)=>void}){
 const mappable = useMemo(() => places.filter(hasVerifiedCoordinates) as MappablePlace[], [places]);
 const node=useRef<HTMLDivElement>(null),map=useRef<Leaflet.Map|null>(null),group=useRef<Leaflet.LayerGroup|null>(null),fitted=useRef('');
 const [ready,setReady]=useState(false),[error,setError]=useState(false),[moved,setMoved]=useState(false),[zoom,setZoom]=useState(0);
 const choose=useRef(onSelect);const current=useRef({places:mappable,center});
 useEffect(()=>{choose.current=onSelect;current.current={places:mappable,center};},[onSelect,mappable,center]);
 useEffect(()=>{let disposed=false;void import('leaflet').then(L=>{if(disposed||!node.current)return;const m=L.map(node.current,{zoomControl:false,scrollWheelZoom:false}).setView(current.current.center,13);map.current=m;const tiles=mapTileConfig();let tileFailed=false;L.tileLayer(tiles.url,{maxZoom:19,attribution:tiles.attribution,updateWhenIdle:true,keepBuffer:1}).on('loading',()=>{tileFailed=false;}).on('tileerror',()=>{tileFailed=true;setError(true);}).on('load',()=>setError(tileFailed)).addTo(m);m.attributionControl.setPrefix(false);group.current=L.layerGroup().addTo(m);m.on('dragend',()=>setMoved(true));m.on('zoomend',()=>setZoom(v=>v+1));setReady(true);}).catch(()=>{if(!disposed)setError(true);});return()=>{disposed=true;map.current?.remove();map.current=null;group.current=null;}},[]);
 const signature=center.join(',')+'|'+mappable.map(p=>p.id+':'+p.lat+','+p.lng).join('|');
 useEffect(()=>{if(!ready||!map.current||fitted.current===signature)return;fitted.current=signature;void import('leaflet').then(L=>{const m=map.current;if(!m)return;const points:Leaflet.LatLngTuple[]=[center,...mappable.map(p=>[p.lat,p.lng] as Leaflet.LatLngTuple)];if(points.length>1)m.fitBounds(L.latLngBounds(points),{padding:[45,65],maxZoom:15,animate:false});else m.setView(center,13,{animate:false});setMoved(false);});},[signature,ready,center,mappable]);
 useEffect(()=>{if(!ready||!map.current)return;let disposed=false;void import('leaflet').then(L=>{const m=map.current,g=group.current;if(disposed||!m||!g)return;g.clearLayers();L.circleMarker(center,{radius:18,color:'#3b82f6',weight:1,opacity:.2,fillColor:'#3b82f6',fillOpacity:.12}).addTo(g);L.circleMarker(center,{radius:8,color:'#fff',weight:3,fillColor:'#3b82f6',fillOpacity:1}).bindTooltip('Seçili konum').addTo(g);
 const points=mappable.map((p,i)=>{const point=m.project([p.lat,p.lng],m.getZoom());return {x:point.x,y:point.y,p,number:i+1};});
 const nearest=mappable.length?mappable.reduce((a,b)=>(a.distance??Infinity)<(b.distance??Infinity)?a:b).id:null;
 const separate=(id:string)=>id===selected||id===hovered||id===nearest;
 const ordinary=points.filter(r=>!separate(r.p.id));
 const cells=[...clusterMapPoints(ordinary),...points.filter(r=>separate(r.p.id)).map(r=>[r])];
 for(const rows of cells){if(rows.length>1){const lat=rows.reduce((v,r)=>v+r.p.lat,0)/rows.length,lng=rows.reduce((v,r)=>v+r.p.lng,0)/rows.length;const cluster=L.marker([lat,lng],{icon:L.divIcon({className:'pharmacy-cluster',html:`<span><i>••</i>${rows.length}</span>`,iconSize:[44,44],iconAnchor:[22,22]}),title:`${rows.length} eczane; yakınlaştır`,alt:`${rows.length} eczane; yakınlaştır`}).addTo(g);cluster.on('click',()=>{if(m.getZoom()>=19){const content=document.createElement('div');content.className='cluster-pharmacies';rows.forEach(({p})=>{const button=document.createElement('button');button.textContent=p.name;button.onclick=()=>{m.closePopup();choose.current(p);};content.appendChild(button);});L.popup().setLatLng([lat,lng]).setContent(content).openOn(m);}else m.fitBounds(L.latLngBounds(rows.map(r=>[r.p.lat,r.p.lng])),{padding:[50,50],maxZoom:Math.min(19,m.getZoom()+3),animate:false});});cluster.getElement()?.setAttribute('aria-label',`${rows.length} eczaneyi görmek için yakınlaştır`);continue;}
 const {p,number}=rows[0],active=p.id===selected||p.id===hovered;
 const marker=L.marker([p.lat,p.lng],{icon:L.divIcon({className:'place-marker '+(active?'is-active':''),html:`<span><i>E</i></span><b class="pin-index">${number}</b>`,iconSize:[44,48],iconAnchor:[22,44]}),title:`${number}. ${p.name}`,alt:p.name,zIndexOffset:active?1000:0}).addTo(g);const label=document.createElement('span');label.textContent=p.name;marker.bindTooltip(label,{permanent:p.id===selected,direction:'top',offset:[0,-39],className:'pharmacy-map-tooltip'}).on('click',()=>choose.current(p));marker.getElement()?.setAttribute('aria-label',`${number}. ${p.name}; eczaneyi seç`);
 }
 });return()=>{disposed=true;};},[mappable,center,selected,hovered,ready,zoom]);
 useEffect(()=>{const p=mappable.find(p=>p.id===selected);if(p&&ready)map.current?.setView([p.lat,p.lng],Math.max(map.current.getZoom(),15),{animate:false});},[selected,ready,mappable]);
 useEffect(()=>{if(!node.current)return;const resize=new ResizeObserver(()=>{const m=map.current;if(!m||!node.current||node.current.clientWidth===0)return;const size=m.getSize();if(size.x===node.current.clientWidth&&size.y===node.current.clientHeight)return;m.invalidateSize({pan:false});void import('leaflet').then(L=>{if(map.current!==m)return;const {places,center}=current.current;m.fitBounds(L.latLngBounds([center,...places.map(p=>[p.lat,p.lng] as Leaflet.LatLngTuple)]),{padding:[45,65],maxZoom:places.length?15:13,animate:false});});});resize.observe(node.current);return()=>resize.disconnect()},[]);
 const fitAll=()=>{fitted.current='';void import('leaflet').then(L=>{map.current?.fitBounds(L.latLngBounds([center,...mappable.map(p=>[p.lat,p.lng] as Leaflet.LatLngTuple)]),{padding:[45,65],maxZoom:mappable.length?15:13,animate:false});setMoved(false);});};
 const focusCenter=()=>{map.current?.setView(center,15,{animate:false});setMoved(false);};
 return <div className="map-frame"><div className="map-canvas" ref={node} role="region" aria-label="Numaralı nöbetçi eczane pinleri"/>
 <div className="map-heading"><span className="map-heading-icon"><MapPin size={17}/></span><div><b>Nöbetçi eczaneler</b><small>{loading?'Yakın çevre taranıyor':failed?'Güncel kayıtlar alınamadı':unsupported?'Resmî nöbet listesini aç':mappable.length?mappable.length+' eczane · Pinlerden birini seç':places.length?'Konumu doğrulanabilen pin yok; listede görüntüle':'Bu bölgede sonuç yok'}</small></div><span className="map-live-dot"/></div>
 <div className="map-tools"><button onClick={fitAll} aria-label="Tüm pinleri göster" title="Tüm pinleri göster"><Expand size={17}/></button><button onClick={focusCenter} aria-label="Seçili konuma odaklan" title="Seçili konuma odaklan"><LocateFixed size={18}/></button><span/><button onClick={()=>map.current?.zoomIn()} aria-label="Yakınlaştır" title="Yakınlaştır"><Plus size={19}/></button><button onClick={()=>map.current?.zoomOut()} aria-label="Uzaklaştır" title="Uzaklaştır"><Minus size={19}/></button></div>
 {moved&&<button className="search-map-area" onClick={()=>{const c=map.current?.getCenter();if(c){onSearchArea(c.lat,c.lng);setMoved(false);}}}><Search size={15}/>Bu bölgede ara</button>}
 {!mappable.length&&<div className={'map-empty'+(loading?' map-empty-loading':'')}>{loading?<><span className="map-loading-mark"><LoaderCircle size={19} className="spin"/></span><span className="map-loading-copy"><b>Yakın çevren taranıyor</b><small>Nöbetçi eczaneler haritada gösterilecek</small></span></>:<><span>{failed?'Güncel eczane kayıtları alınamadı.':unsupported?'Bu ilde otomatik liste bulunmuyor.':places.length?'Bu eczanelerin harita konumu doğrulanamadı; listeden inceleyebilirsin.':'Bu bölgede eczane bulunamadı.'}</span><button onClick={failed?onRetry:onShowList}>{failed?'Tekrar dene':'Listeyi göster'}</button></>}</div>}
 {error&&<div className="map-error" role="status">Harita görüntüsü yüklenemedi. <button onClick={onShowList}>Eczane listesini aç</button></div>}
 <div className="map-legend"><span className="legend-pharmacy"/> Eczane <span className="legend-location"/> Arama konumu</div>
 </div>;
}
