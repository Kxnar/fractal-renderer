// Render a single field. This function also runs in a self-contained worker so
// that opening the site directly from disk needs neither CORS nor a server.
function renderField({id,w,h,span,cx,cy,zoom}) {
  const pixels=new Uint8ClampedArray(w*h*4);
  const unit=span/Math.min(w,h);
  let seed=14739;
  const roll=()=> (seed=seed*16807%2147483647)/2147483647;
  const geometry=['tree','sierpinski','fern'].includes(id);
  const julia=id==='julia'||id==='dendrite';
  const ship=id==='burning-ship', conj=id==='tricorn', newton=id==='newton';
  const jx=id==='julia'?-.4:-.8, jy=id==='julia' ? .6 : .156;
  const max=100+Math.round(Math.log2(zoom)*18);
  const pigments={
    julia:[[12,17,40],[49,50,96],[161,92,100],[243,171,94],[255,239,190]],
    'burning-ship':[[25,9,20],[85,26,32],[172,49,32],[231,127,56],[255,245,184]],
    tricorn:[[10,16,32],[28,63,93],[69,123,156],[146,194,189],[254,243,201]],
    mandelbrot:[[16,11,31],[48,25,68],[95,61,130],[212,136,103],[255,237,182]],
    dendrite:[[6,15,24],[16,52,64],[44,98,92],[203,145,70],[255,239,174]]
  };
  const colors=pigments[id]||pigments.dendrite;
  const lut=[];
  for(let i=0;i<1024;i++){
    const p=i/256,a=Math.floor(p);
    lut.push(colors[a].map((c,k)=>c+(colors[a+1][k]-c)*(p-a)));
  }
  // Smooth escape counts give the spirals a continuous surface. Thin contour
  // lines pick out the repeated folds, like the hatching of an engraved plate.
  for(let y=0;y<h;y++){
    const py=cy+(y-h/2)*unit;
    for(let x=0;x<w;x++){
      const px=cx+(x-w/2)*unit,k=(y*w+x)*4;
      let value=0, level=0, hue=0;
      if(!geometry){
        let u=julia||newton?px:0, v=julia||newton?py:0, n=0;
        if(newton){
          // Newton iteration for z³ = 1, expressed using 1/z².
          for(;n<39;n++){
            const a=u*u-v*v,b=2*u*v,d=a*a+b*b+1e-20;
            const du=(a/d-u)/3,dv=(-b/d-v)/3;
            u+=du;v+=dv;
            if(du*du+dv*dv<1e-9)break;
          }
          hue=u>0?0:v>0?1:2;
          value=.5+.5*Math.cos(n*1.33);
          level=Math.min(1,(n+1)*.084);
        }else{
          const a=julia?jx:px,b=julia?jy:py;
          for(;n<max && u*u+v*v<256;n++){
            let next=2*u*v;
            if(ship)next=Math.abs(next);
            if(conj)next=-next;
            u=u*u-v*v+a;
            v=next+b;
          }
          if(n<max){
            const count=n+1-Math.log2(.5*Math.log(u*u+v*v));
            const angle=2.82*Math.sqrt(Math.max(.01,count))-.18;
            const band=Math.cos(angle);
            value=.4+.34*band+.17*Math.cos(angle*2.8)+.085*Math.cos(count*6.283);
            value+=.23*Math.pow(.5+.5*Math.cos(count*3.14),14);
            level=1-Math.exp(-Math.max(count,0)*.135);
          }
        }
      }
      const grain=(roll()-.5)*10;
      const c=lut[Math.round(Math.max(0,Math.min(1,value))*1023)];
      const base=7+grain+3*Math.sin(px*7+Math.sin(py*8+px));
      pixels[k]=base+c[0]*level;
      pixels[k+1]=base+3+c[1]*level*(hue===1 ? .47 : 1);
      pixels[k+2]=base+10+c[2]*level*(hue===2?1.75:1);
      pixels[k+3]=255;
    }
  }

  if(geometry){
    // Accumulate actual point visits before applying the logarithmic exposure.
    const hits=new Float32Array(w*h);
    function dot(x,y,strength){
      const i=Math.floor((x-cx)/unit+w/2),j=Math.floor((y-cy)/unit+h/2);
      if(i>=0&&j>=0&&i<w&&j<h)hits[j*w+i]+=strength;
    }
    if(id==='tree'){
      const branch=(x,y,angle,len,depth)=>{
        const dx=Math.sin(angle)*len,dy=-Math.cos(angle)*len;
        const count=Math.ceil(len/unit*3);
        for(let i=0;i<count;i++){
          const offset=(roll()-.5)*len*.035;
          dot(x+dx*i/count+offset,y+dy*i/count+offset,.9);
        }
        if(depth>0){
          const s=(28+depth*2)*Math.PI/180;
          branch(x+dx,y+dy,angle+s,len*.685,depth-1);
          branch(x+dx,y+dy,angle-s,len*.685,depth-1);
        }
      };
      branch(0,1.2,0,.86,12);
    }else{
      let x=0,y=0;
      const count=Math.min(8000000,w*h*5*zoom);
      for(let step=0;step<count;step++){
        const r=roll();
        if(id==='fern'){
          const old=x;
          if(r<.01){x=0;y*=.16}
          else if(r<.86){x=.85*x+.04*y;y=-.04*old+.85*y+1.6}
          else if(r<.93){x=.2*x-.26*y;y=.23*old+.22*y+1.6}
          else {x=-.15*x+.28*y;y=.26*old+.24*y+.44}
          dot((x-.16)*.245,(5-y)*.245,.7);
        }else{
          x=x/2+(r<1/3?-.68:r<2/3 ? .68 : 0);
          y=y/2+(r<2/3 ? .56 : -.62);
          dot(x,y,.3);
        }
      }
    }
    for(let i=0;i<hits.length;i++){
      if(!hits[i])continue;
      const exposure=Math.log1p(hits[i]);
      const glow=Math.min(1,exposure*.34);
      const color=lut[Math.floor(450+570*glow)];
      for(let j=0;j<3;j++)pixels[4*i+j]+=color[j]*glow;
    }
  }
  return pixels;
}
