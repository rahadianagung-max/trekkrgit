// Semua gambar digambar lewat canvas. Proyeksi isometrik: a ke kanan bawah, b ke kiri bawah.
const cv=document.getElementById('cv'),cx=cv.getContext('2d');
let W=0,H=0,U=8,OX=0,OY=0,viewT=null;const LA=14,LB=24,DISP='"Titan One","Arial Black",sans-serif';
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
const P=(a,b,z=0)=>[OX+(a-b)*.9*U,OY+(a+b)*.5*U-z*U];
const lot=i=>[(i%2)*LA,(i>>1)*LB];
function fit(){const r=cv.parentNode.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);W=r.width;H=r.height;cv.width=W*d;cv.height=H*d;cx.setTransform(d,0,0,d,0,0);viewT=null}
const ROWS=()=>Math.ceil(Math.min(CFG.maxCourt,G.courts+1)/2);
function cam(n){const rows=ROWS(),A=2*LA-4,B=rows*LB-4,w=(A+B)*.9,h=(A+B)*.5;
 const u=Math.min((W-20)/w,H*.66/h),x=W/2-(A-B)/2*.9*u,y=H*.6-(A+B)/4*u;
 if(!viewT)viewT=[u,x,y];else viewT=viewT.map((v,i)=>v+([u,x,y][i]-v)*.06);[U,OX,OY]=viewT}
function poly(pts,f,s,lw=1){cx.beginPath();pts.forEach((p,i)=>i?cx.lineTo(p[0],p[1]):cx.moveTo(p[0],p[1]));cx.closePath();if(f){cx.fillStyle=f;cx.fill()}if(s){cx.strokeStyle=s;cx.lineWidth=lw;cx.stroke()}}
function seg(p,q,c,lw){cx.strokeStyle=c;cx.lineWidth=lw;cx.beginPath();cx.moveTo(...p);cx.lineTo(...q);cx.stroke()}
const flat=(a,b,w,d,z,f,s,lw)=>poly([P(a,b,z),P(a+w,b,z),P(a+w,b+d,z),P(a,b+d,z)],f,s,lw);
function box(a,b,w,d,h,l,r,t,z=0){poly([P(a,b+d,z),P(a+w,b+d,z),P(a+w,b+d,z+h),P(a,b+d,z+h)],l);poly([P(a+w,b,z),P(a+w,b+d,z),P(a+w,b+d,z+h),P(a+w,b,z+h)],r);if(t)flat(a,b,w,d,z+h,t)}
const mix=(a,b,t)=>{const f=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));a=f(a);b=f(b);return`rgb(${a.map((v,i)=>v+(b[i]-v)*t|0)})`};
const ROOF=[['#d9643c','#b4482a'],['#c9553a','#a13c28'],['#e07b45','#ba5c2e'],['#8c5a4a','#6e4336']],WALL=[['#f6e7c8','#ddc79c'],['#cfe6dc','#aaccbd'],['#f3cfc0','#d9a996'],['#dfe4ee','#b9c2d4']];
const HOUSES=[];for(const r of[-22,-12]){for(let b=-22;b<82;b+=9)HOUSES.push([r,b]);for(let a=-3;a<44;a+=9)HOUSES.push([a,r])}
HOUSES.sort((x,y)=>x[0]+x[1]-y[0]-y[1]);
function house(a,b,i,night,mad){
 if(G.loc!=='permukiman'){const big=G.loc==='strategis',h=big?7+(i*7%5)*2.6:5+(i*5%3)*1.3,c=big?[['#9cc4e4','#6f9cc4','#c7dff0'],['#e8e2d4','#c9c0ad','#f4f0e6'],['#7f8fb0','#5f6f92','#a9b6d0']][i%3]:[['#f3e3c3','#d8c194','#b7aa8e'],['#e9b8a4','#cc917b','#a8958c'],['#c9ddd2','#a4c0b1','#97a9a0']][i%3];
  box(a,b,7.6,7.6,h,c[0],c[1],c[2]);const lit=night>.35;for(let z=1.6;z<h-1;z+=2.4)for(const x of[.8,3.1,5.4]){const f=lit&&(i+x*3+z*2|0)%3?'#ffe27a':big?'#3f6c95':'#5a6f8c';poly([P(a+x,b+7.6,z),P(a+x+1.4,b+7.6,z),P(a+x+1.4,b+7.6,z+1.3),P(a+x,b+7.6,z+1.3)],f);poly([P(a+7.6,b+x,z),P(a+7.6,b+x+1.4,z),P(a+7.6,b+x+1.4,z+1.3),P(a+7.6,b+x,z+1.3)],f)}
  return}const w=WALL[i%4],r=ROOF[(i*3+1)%4],h=3.4+(i*7%3)*.9,d=7;
 box(a,b,d,d,h,w[0],w[1]);
 const m=d/2,A=P(a-.6,b+d+.6,h),B=P(a+d+.6,b+d+.6,h),C=P(a+d+.6,b-.6,h),D=P(a-.6,b-.6,h),T1=P(a+m,b+d+.6,h+3),T2=P(a+m,b-.6,h+3);
 poly([D,A,T1,T2],r[0]);poly([B,C,T2,T1],r[1]);poly([A,B,T1],w[0]);
 const lit=night>.35&&i%3;const win=(x,y,side)=>{const q=side?[P(a+d,b+x,y),P(a+d,b+x+1.6,y),P(a+d,b+x+1.6,y+1.5),P(a+d,b+x,y+1.5)]:[P(a+x,b+d,y),P(a+x+1.6,b+d,y),P(a+x+1.6,b+d,y+1.5),P(a+x,b+d,y+1.5)];poly(q,lit?'#ffe27a':'#4d6c8f')};
 win(1.2,1.4);win(4.2,1.4);win(1.2,1.4,1);win(4.2,1.4,1);
 if(mad&&i%4===1){const p=P(a+d,b+d,h+2.5+(calm?0:Math.sin(now*6+i)*.3));bubble(p[0],p[1],'Berisik!','#e3222b','#fff',11)}}
// gedung fasilitas milik pemain, menggantikan bangunan di belakang court
const FSPOT=[[1,-11],[10,-11],[19,-11],[-11,1],[-11,10],[-11,19]];
function facil(){UPS.filter(u=>u.fas&&G.up[u.k]).forEach((u,j)=>{const[a,b]=FSPOT[j],h=4.6;box(a,b,8,8,h,'#fff7e6','#e2d6bb',u.col);box(a-.4,b-.4,8.8,8.8,.7,u.col,u.col,u.col,h);
  for(const x of[.8,4.4]){poly([P(a+x,b+8,.3),P(a+x+2.6,b+8,.3),P(a+x+2.6,b+8,3),P(a+x,b+8,3)],'#ffe9a0');poly([P(a+8,b+x,.3),P(a+8,b+x+2.6,.3),P(a+8,b+x+2.6,3),P(a+8,b+x,3)],'#ffd766')}
  const p=P(a+4,b+4,h+2.6);bubble(p[0],p[1],u.n.split(' ')[0]==='Kamar'?'WC sultan':u.n.split(' ')[0]==='Toko'?'Toko raket':u.n,u.col,'#fff',11,5)})}
const RSPOT=[[-10,-10],[-1,-20],[-20,-1]];
function rivals(){(G.rival||[]).forEach((v,i)=>{const[a,b]=RSPOT[i],h=6;box(a,b,8,8,h,'#f4f4f4','#d5d8e0',v.col);box(a-.4,b-.4,8.8,8.8,.8,v.col,v.col,v.col,h);const p=P(a+4,b+4,h+3.4+i*3.6);bubble(p[0],p[1],v.s+' '+v.price+'rb',v.col,'#fff',11,5);if(v.promo>0)bubble(p[0],p[1]-20-(calm?0:Math.abs(Math.sin(now*4))*4),'PROMO!','#ffc91f','#14213d',12,5)})}
function crowd(){if(!R)return;const e=ROWS()*LB,n=Math.min(12,Math.round(R.crowd||0));for(let k=0;k<n;k++){const f=FOLK[(k*3+R.seed)%FOLK.length],x=1+(k%6)*3.4,y=e-2.2+(k>5?1.7:0),p=P(x,y);person(cx,p[0],p[1],U*3.6,f,TIERS[k%4].c,calm?0:now*3+k,k%2?1:-1)}
 for(const w of R.walk){const q=Math.min(1,w.t),a=w.x+(w.a-w.x)*q,b=w.y+(w.b-w.y)*q,p=P(a,b);for(let j=0;j<2;j++)person(cx,p[0]+j*U*1.6,p[1]+j*U*.6,U*3.7,FOLK[(w.f+j)%FOLK.length],TIERS[(w.f+j)%4].c,now*12+j,w.a>w.x?1:-1)}}
// layar Trekkr Leaderboard di antara dua baris court
const PAPAN=()=>[9,21.2];
function papan(){if(!G.papan)return;const[a,b]=PAPAN();box(a+.4,b,.4,.4,2,'#2a3242','#1a2130');box(a+4.8,b,.4,.4,2,'#2a3242','#1a2130');box(a-.2,b-.1,6,.7,5,'#090d14','#05070b','#ff5900',2);for(let i=0;i<4;i++){const z=5.9-i*1.05,w=[4.6,3.9,3.2,2.6][i];poly([P(a+.4,b+.62,z),P(a+.4+w,b+.62,z),P(a+.4+w,b+.62,z-.55),P(a+.4,b+.62,z-.55)],i?'#7e8aa0':'#d2f802')}
 if(R&&G.kl.length){const p=P(a+2.8,b,8.6);bubble(p[0],p[1],'#1 '+G.kl[0].n,'#090d14','#d2f802',11,5)}}
const inFac=o=>{const n=UPS.filter(u=>u.fas&&G.up[u.k]).length;return[...FSPOT.slice(0,n),...RSPOT.slice(0,(G.rival||[]).length)].some(([a,b])=>o[0]<a+8.5&&o[0]+7.6>a-.5&&o[1]<b+8.5&&o[1]+7.6>b-.5)};
function car(a,b,c,along){const w=along?4:2,d=along?2:4;box(a,b,w,d,1,c,mix(c,'#000000',.25),c);box(a+w*.2,b+d*.2,w*.6,d*.6,.8,'#cfe4f2','#a7c3d6',mix(c,'#ffffff',.25),1)}
const VAN=()=>{const e=ROWS()*LB;return[24,e+3.4]};
function bubble(x,y,t,bg,fg,s=14,pad=7){cx.font=`400 ${s}px ${DISP}`;const w=cx.measureText(t).width+pad*2,h=s+pad*1.3;x=Math.max(w/2+3,Math.min(W-w/2-3,x));cx.fillStyle='#14213d';rr(x-w/2-2,y-h/2-2,w+4,h+4,9);cx.fillStyle=bg;rr(x-w/2,y-h/2,w,h,7);cx.fillStyle=fg;cx.textAlign='center';cx.textBaseline='middle';cx.fillText(t,x,y+1)}
function rr(x,y,w,h,r){cx.beginPath();if(cx.roundRect)cx.roundRect(x,y,w,h,r);else cx.rect(x,y,w,h);cx.fill()}
// Orang: s = tinggi badan px
function person(c,x,y,s,f,shirt,pose=0,face=1){const u=s/10;c.save();c.translate(x,y);c.scale(face,1);
 c.fillStyle='#0003';c.beginPath();c.ellipse(0,0,2.6*u,.9*u,0,0,7);c.fill();
 const st=Math.sin(pose)*1.1*u,hop=-Math.abs(Math.sin(pose))*.5*u;c.lineCap='round';
 c.strokeStyle=f.sk;c.lineWidth=1.1*u;c.beginPath();c.moveTo(-.7*u,-3*u+hop);c.lineTo(-.8*u-st,-.5*u);c.moveTo(.7*u,-3*u+hop);c.lineTo(.8*u+st,-.5*u);c.stroke();
 c.fillStyle='#fff';c.beginPath();c.ellipse(-.6*u-st,-.4*u,.95*u,.5*u,0,0,7);c.ellipse(1*u+st,-.4*u,.95*u,.5*u,0,0,7);c.fill();
 c.translate(0,hop);
 if(f.h==='long'){c.fillStyle=f.hc;c.beginPath();c.ellipse(0,-6.9*u,2.3*u,2.9*u,0,0,7);c.fill()}
 c.fillStyle='#22304f';c.beginPath();c.roundRect?c.roundRect(-1.6*u,-4*u,3.2*u,1.6*u,.5*u):c.rect(-1.6*u,-4*u,3.2*u,1.6*u);c.fill();
 c.fillStyle=shirt;c.beginPath();c.roundRect?c.roundRect(-1.8*u,-6.4*u,3.6*u,3.1*u,1*u):c.rect(-1.8*u,-6.4*u,3.6*u,3.1*u);c.fill();
 c.fillStyle='#0002';c.fillRect(-1.8*u,-6*u,.9*u,2.5*u);
 const sw=Math.sin(pose*1.3)*.7;c.strokeStyle=f.sk;c.lineWidth=.95*u;c.beginPath();c.moveTo(1.5*u,-5.7*u);c.lineTo(2.8*u,-5*u-sw*u);c.moveTo(-1.6*u,-5.7*u);c.lineTo(-2.4*u,-4.4*u);c.stroke();
 c.save();c.translate(2.9*u,-5.1*u-sw*u);c.rotate(.5+sw*.6);c.fillStyle='#14213d';c.fillRect(-.2*u,-1.4*u,.5*u,1.5*u);c.beginPath();c.ellipse(0,-2.5*u,1.15*u,1.45*u,0,0,7);c.fill();c.fillStyle='#d2f802';c.beginPath();c.ellipse(0,-2.5*u,.7*u,.98*u,0,0,7);c.fill();c.restore();
 c.fillStyle=f.sk;c.beginPath();c.arc(0,-7.8*u,1.85*u,0,7);c.fill();
 c.fillStyle=f.hc;c.beginPath();
 if(f.h==='hijab'){c.arc(0,-7.9*u,2.25*u,0,7);c.moveTo(0,0);c.ellipse(0,-6.1*u,2.1*u,1.1*u,0,0,7);c.fill();c.fillStyle=f.sk;c.beginPath();c.ellipse(.25*u,-7.7*u,1.4*u,1.45*u,0,0,7);c.fill()}
 else if(f.h==='cap'){c.arc(0,-8.2*u,1.95*u,Math.PI,0);c.rect(0,-8.5*u,2.9*u,.55*u);c.fill();c.strokeStyle='#14213d55';c.lineWidth=.2*u;c.stroke()}
 else if(f.h==='bald'){c.arc(0,-7.8*u,1.9*u,2.6,3.6);c.fill();c.fillStyle='#e3222b';c.fillRect(-1.85*u,-8.9*u,3.7*u,.6*u)}
 else{c.arc(0,-8.1*u,1.98*u,Math.PI*.95,Math.PI*2.02);c.fill()}
 c.fillStyle='#14213d';c.beginPath();c.arc(.4*u,-7.7*u,.25*u,0,7);c.arc(1.25*u,-7.7*u,.25*u,0,7);c.fill();
 c.strokeStyle='#14213d';c.lineWidth=.22*u;c.beginPath();c.arc(.8*u,-7.1*u,.45*u,.2,2.9);c.stroke();
 if(f.n==='Bapak Kompetitif'){c.lineWidth=.45*u;c.beginPath();c.moveTo(.2*u,-7.15*u);c.lineTo(1.5*u,-7.15*u);c.stroke()}
 c.restore()}
const pics={};function pic(fi,t){const k=fi+'_'+t;if(!pics[k]){const c=document.createElement('canvas');c.width=84;c.height=112;person(c.getContext('2d'),34,107,100,FOLK[fi],TIERS[t].c);pics[k]=c.toDataURL()}return pics[k]}
const SPOT=[[3,5],[7,5],[3,15],[7,15]];
function wall(p,q,h,g){poly([P(...p),P(...q),P(...q,h),P(...p,h)],g?'rgba(205,238,255,.30)':'rgba(40,60,90,.10)');seg(P(...p,h),P(...q,h),'#1c2c4c',Math.max(1.2,U*.2));if(g){const m=[p[0]+(q[0]-p[0])*.3,p[1]+(q[1]-p[1])*.3],n=[p[0]+(q[0]-p[0])*.42,p[1]+(q[1]-p[1])*.42];seg(P(...m,h*.25),P(...n,h*.85),'#ffffffa0',U*.22)}}
const post=(a,b,h)=>seg(P(a,b),P(a,b,h),'#1c2c4c',Math.max(1.2,U*.22));
function court(i,c,night){const[a,b]=lot(i),t=now;
 flat(a-1.6,b-1.6,13.2,23.2,0,'#d8cfb8');flat(a-.3,b-.3,10.6,20.6,0,G.jenis==='spanyol'?'#d9a514':G.jenis==='lokal'?'#7d6f57':'#0e3f86');
 const wet=!!(R&&R.basah>0&&!G.atap),tp=G.jenis,col=c.st==='seal'?'#7b8494':wet?'#3b6796':{lokal:['#3f9a63','#4a8f5c'],tiongkok:['#1f7ae0','#2a6fd0'],spanyol:['#e0602a','#7a4fd0']}[tp][i%2];
 flat(a,b,10,20,0,col);const L='#ffffffe6',lw=Math.max(1,U*.17);
 flat(a+.2,b+.2,9.6,19.6,0,null,L,lw);seg(P(a,b+3),P(a+10,b+3),L,lw);seg(P(a,b+17),P(a+10,b+17),L,lw);seg(P(a+5,b+3),P(a+5,b+17),L,lw);
 if(tp==='lokal'){for(const[x,y]of[[2,6],[8,13]]){const p=P(a+x,b+y);seg(p,[p[0]+U*1.4,p[1]+U*.5],'#2f6e47',1.5);seg([p[0]+U*1.4,p[1]+U*.5],[p[0]+U*2,p[1]-U*.1],'#2f6e47',1.5)}}
 if(wet)for(const[x,y,r]of[[3,5,2],[7,12,2.4],[4,16,1.7]]){const p=P(a+x,b+y);cx.fillStyle='#a9d5f3aa';cx.beginPath();cx.ellipse(p[0],p[1],r*U*1.1*1,r*U*.55*1,0,0,7);cx.fill()}
 // dinding belakang
 wall([a,b],[a+10,b],3,1);wall([a,b],[a,b+4],3,1);wall([a,b+4],[a,b+16],2.4,0);wall([a,b+16],[a,b+20],3,1);
 for(const y of[0,4,8,12,16,20])post(a,b+y,3);post(a+5,b,3);post(a+10,b,3);
 const sz=U*(c.tag==='academy'?3:3.9),ps=c.players;
 const draw=k=>{const p=ps[k],s=SPOT[k],run=c.st==='play'&&!R?.rain;let x=s[0],y=s[1],po=0;if(run&&!calm){x+=Math.sin(t*2.3+k*2)*1.3;y+=Math.cos(t*1.9+k*1.7)*1.3;po=t*9+k*2}
  const q=P(a+x,b+y);if(p)person(cx,q[0],q[1],sz,FOLK[p.f],TIERS[p.show].c,po,k<2?-1:1);
};
 draw(0);draw(1);
 poly([P(a,b+10),P(a+10,b+10),P(a+10,b+10,.95),P(a,b+10,.95)],'#14213d66');seg(P(a,b+10,.95),P(a+10,b+10,.95),'#fff',U*.22);
 if(c.st==='play'&&!(R&&R.rain)){const f=(t*1.15+i*.3)%2,k=f<1?f:2-f,x=5+Math.sin(Math.floor(t*1.15+i*.3)*2.4)*2.2,p=P(a+x,b+4+k*12,1+Math.sin(k*Math.PI)*3.6),g=P(a+x,b+4+k*12);cx.fillStyle='#0004';cx.beginPath();cx.ellipse(g[0],g[1],U*.4,U*.2,0,0,7);cx.fill();cx.fillStyle='#e7ff3d';cx.beginPath();cx.arc(p[0],p[1],Math.max(2.2,U*.36),0,7);cx.fill()}
 draw(2);draw(3);
 wall([a+10,b],[a+10,b+4],3,1);wall([a+10,b+16],[a+10,b+20],3,1);wall([a,b+20],[a+10,b+20],3,1);
 for(const y of[4,16,20])post(a+10,b+y,3);post(a,b+20,3);post(a+5,b+20,3);
 if(G.atap){for(const y of[0,20]){post(a,b+y,6);post(a+10,b+y,6)}poly([P(a,b,6),P(a+5,b,7.6),P(a+5,b+20,7.6),P(a,b+20,6)],'#ffffff30','#ffffffb0',1.5);poly([P(a+10,b,6),P(a+5,b,7.6),P(a+5,b+20,7.6),P(a+10,b+20,6)],'#ffffff22','#ffffffb0',1.5)}
 if(night>.25)for(const[x,y]of[[-.6,10],[10.6,10]]){post(a+x,b+y,6.4);const p=P(a+x,b+y,6.6);const g=cx.createRadialGradient(p[0],p[1],0,p[0],p[1],U*4);g.addColorStop(0,'rgba(255,250,205,.75)');g.addColorStop(1,'rgba(255,250,205,0)');cx.fillStyle=g;cx.fillRect(p[0]-U*4,p[1]-U*4,U*8,U*8)}
 if(!R)return;const m=P(a+5,b+10,5.4),PG={turnamen:['TURNAMEN','#e3222b','#fff'],regular:['Liga Trekkr','#090d14','#d2f802'],academy:['Academy','#1667c7','#fff'],komunitas:['Komunitas','#0b8a4d','#fff']}[c.tag];
 if(c.st==='fix')bubble(m[0],m[1]+(calm?0:Math.sin(t*6)*3),c.rs[0]+' '+rp(hargaRusak(c)),'#ffc91f','#14213d',14);
 else if(c.st==='seal')bubble(m[0],m[1],'DISEGEL','#e3222b','#fff',16);
 else if(c.st==='play'&&PG&&R.courts.findIndex(x=>x.st==='play'&&x.tag===c.tag)===i)bubble(m[0],m[1],PG[0],PG[1],PG[2],12,6)}
function plotSale(i){const[a,b]=lot(i);flat(a-1.6,b-1.6,13.2,23.2,0,'#93b867');flat(a,b,10,20,0,'#a5c878');for(const[x,y]of[[2,3],[8,8],[3,15],[7,17]]){const p=P(a+x,b+y);seg(p,[p[0]-3,p[1]-6],'#5e8a3d',2);seg(p,[p[0]+3,p[1]-6],'#5e8a3d',2)}
 if(i!==G.courts)return;post(a+5,b+10,3);const p=P(a+5,b+10,4.2);bubble(p[0],p[1]-6,'DIJUAL','#fffdf4','#e3222b',14);bubble(p[0],p[1]+17,rp(courtCost()),'#ffc91f','#14213d',13)}
const drops=[...Array(70)].map(()=>[Math.random(),Math.random(),.6+Math.random()*.6]);
let now=0,floats=[];
function float(i,t,c='#fff',s=20){const[a,b]=lot(i),p=P(a+5,b+10,7);floats.push({x:p[0],y:p[1]-floats.filter(f=>f.l>1).length*14,t,c,s,l:1.5})}
// Skala dipasang ulang tiap frame: browser HP bisa mengosongkan memori kanvas (pindah aplikasi, hemat baterai) dan mengembalikan skala ke 1
function siapkan(){const d=cv.width/W;cx.setTransform(d,0,0,d,0,0);cx.globalAlpha=1}
function scene(dt){now+=dt;if(!W)return;siapkan();cam(G.courts);
 const h=R?R.hour:16.5,night=h<17?0:h>19?1:(h-17)/2,dawn=h<8?(8-h)/2:0,dusk=h>15.5&&h<19?1-Math.abs(h-17.3)/1.8:0;
 const g=cx.createLinearGradient(0,0,0,H*.5);let top=mix('#3f9fe8','#131b4a',night),bot=mix('#c9ecfb','#3a3f86',night);if(dusk>0||dawn>0){const k=Math.max(dusk,dawn*.7);g.addColorStop(0,top);g.addColorStop(1,`rgba(255,${160-night*40|0},${95+night*30|0},1)`);cx.fillStyle=bot;cx.fillRect(0,0,W,H);cx.globalAlpha=Math.min(1,k);cx.fillStyle=g;cx.fillRect(0,0,W,H);cx.globalAlpha=1}else{g.addColorStop(0,top);g.addColorStop(1,bot);cx.fillStyle=g;cx.fillRect(0,0,W,H)}
 // gedung jauh
 const hy=P(-12,-12)[1];cx.fillStyle=mix('#8fbfdf','#28306b',night);for(let i=0;i<13;i++){const w=W/9,x=i*W/11-10,hh=30+(i*37%60);cx.fillRect(x,hy-hh-U*3,w*.62,hh+90)}
 poly([P(-24,-24),P(140,-24),P(140,140),P(-24,140)],mix('#b9c98f','#8fa07a',night));
 // jalan depan
 const eb=ROWS()*LB;poly([P(-30,eb+1),P(34,eb+1),P(34,eb+9),P(-30,eb+9)],'#6b7280');poly([P(29,-30),P(37,-30),P(37,eb+9),P(29,eb+9)],'#6b7280');
 for(let x=-24;x<30;x+=7)flat(x,eb+4.7,3.5,.5,0,'#ffe27a');for(let y=-24;y<eb+2;y+=7)flat(32.8,y,.5,3.5,0,'#ffe27a');
 HOUSES.forEach((o,i)=>{if(!inFac(o))house(o[0],o[1],i,night,0)});
 const cars=R?Math.min(9,R.courts.filter(c=>c.st==='play').length*2):4;for(let i=0;i<cars;i++)i%2?car(29.3,eb-6-i*5,['#e3222b','#f2f2f2','#2c3550','#ffc91f'][i%4],0):car(21-i*4.4,eb+1.6,['#f2f2f2','#2c3550','#0b8a4d','#c0c6d2'][i%4],1);
 // gerobak
 box(38.5,eb-9,4,6,3,'#e3222b','#b3151d','#ffc91f');box(37.6,eb-9.6,5.6,7.2,.5,'#ffc91f','#e0a800','#fffdf4',5);
 if(night>0){cx.fillStyle=`rgba(12,16,58,${.5*night})`;cx.fillRect(0,0,W,H);if(night>.35&&G.loc==='permukiman')HOUSES.forEach((o,i)=>{if(i%3&&!inFac(o)){const[a,b]=o,q=(x,s)=>poly(s?[P(a+7,b+x,1.4),P(a+7,b+x+1.6,1.4),P(a+7,b+x+1.6,2.9),P(a+7,b+x,2.9)]:[P(a+x,b+7,1.4),P(a+x+1.6,b+7,1.4),P(a+x+1.6,b+7,2.9),P(a+x,b+7,2.9)],'#ffe27a');if(o[0]===-12)q(4.2,1);if(o[1]===-12)q(1.2,0)}})}
 facil();rivals();
 for(let i=0;i<ROWS()*2;i++)i<G.courts?court(i,R?R.courts[i]:{st:'play',players:DEMO,t:0,dur:1,lbl:0},night):plotSale(i);
 papan();crowd();
 if(R&&R.van){const[a,b]=VAN(),p=P(a,b);person(cx,p[0],p[1],U*4.6,{sk:'#a86f43',h:'cap',hc:'#ff7a1a',n:''},'#ff7a1a',now*5);bubble(p[0],p[1]-U*5.6,'Terus! '+'Usir '+R.van+'x','#ff7a1a','#fff',13)}
 if(R&&G.warga>60&&G.loc==='permukiman'){const l=HOUSES.map((o,i)=>[o,i]).filter(([o])=>(o[0]===-12&&o[1]>0&&o[1]<eb)||(o[1]===-12&&o[0]>0&&o[0]<28));l.forEach(([o,i],n)=>{if(n%3===0){const p=P(o[0]+7,o[1]+7,6+(calm?0:Math.sin(now*7+i)*.4));if(p[0]>25&&p[0]<W-25)bubble(p[0],p[1],'BERISIK!','#e3222b','#fff',12)}})}
 if(R&&R.rain>0){cx.fillStyle='#24345a55';cx.fillRect(0,0,W,H);cx.strokeStyle='#d5ecffb0';cx.lineWidth=1.4;cx.beginPath();for(const d of drops){const y=((d[1]+now*d[2]*1.7)%1)*H,x=d[0]*W-y*.08;cx.moveTo(x,y);cx.lineTo(x-2,y+14)}cx.stroke()}
 if(R&&mode==='play'&&jalan('turnamen'))bubble(W/2,76,'Pakai turnamenpadel.com','#d2f802','#090d14',14,8);
 floats=floats.filter(f=>(f.l-=dt)>0);for(const f of floats){cx.globalAlpha=Math.min(1,f.l*2);cx.font=`400 ${f.s}px ${DISP}`;cx.textAlign='center';cx.lineWidth=6;cx.lineJoin='round';cx.strokeStyle='#14213d';const y=f.y-(1.5-f.l)*34,w=cx.measureText(f.t).width/2+6,x=Math.max(w,Math.min(W-w,f.x));cx.strokeText(f.t,x,y);cx.fillStyle=f.c;cx.fillText(f.t,x,y);if(f.h!=null)muka(x-w-9,y-6,10,f.h);cx.globalAlpha=1}}
function muka(x,y,r,h){const m=Math.max(-1,Math.min(1,(h-50)/36))*r*.42;cx.lineWidth=2;cx.strokeStyle='#14213d';cx.fillStyle=h<42?'#e3222b':h<62?'#ffc91f':'#2fbf78';cx.beginPath();cx.arc(x,y,r,0,7);cx.fill();cx.stroke();cx.fillStyle='#14213d';cx.beginPath();cx.arc(x-r*.35,y-r*.2,1.6,0,7);cx.arc(x+r*.35,y-r*.2,1.6,0,7);cx.fill();cx.beginPath();cx.moveTo(x-r*.45,y+r*.35);cx.quadraticCurveTo(x,y+r*.35+m*1.6,x+r*.45,y+r*.35);cx.stroke()}
const DEMO=[{f:0,show:0},{f:2,show:1},{f:1,show:2},{f:4,show:3}];
function hitCourt(x,y){const p=(x-OX)/(.9*U),k=(z)=>(y-OY+z*U)/(.5*U);for(const z of[0,2.5,5.4]){const q=k(z),a=(q+p)/2,b=(q-p)/2;for(let i=0;i<CFG.maxCourt;i++){const[c,d]=lot(i);if(a>c-1.8&&a<c+11.8&&b>d-1.8&&b<d+21.8&&i<=G.courts)return i}}return-1}
