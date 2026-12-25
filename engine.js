function fieldPalette(id){
  const pigments=fieldPalette.colors||(fieldPalette.colors={
    julia:[[12,17,40],[49,50,96],[161,92,100],[243,171,94],[255,239,190]],
    'burning-ship':[[25,9,20],[85,26,32],[172,49,32],[231,127,56],[255,245,184]],
    tricorn:[[10,16,32],[28,63,93],[69,123,156],[146,194,189],[254,243,201]],
    mandelbrot:[[16,11,31],[48,25,68],[95,61,130],[212,136,103],[255,237,182]],
    dendrite:[[6,15,24],[16,52,64],[44,98,92],[203,145,70],[255,239,174]]
  });
  return pigments[id]||pigments.dendrite;
}

// Only used beyond the original 100,000× ceiling. A 448-bit fraction leaves
// over 80 guard bits at 10^100×, including Seahorse Valley's narrow span.
function deepEvaluator(kind,fx,fy,end,radius){
  const bits=448n,scale=2**448;
  const mandel=kind===0||kind>=3;
  const cr=mandel?fx:BigInt((kind===1?-.8:-.4)*scale);
  const ci=mandel?fy:BigInt((kind===1 ? .156 : .6)*scale);
  function orbit(x,y){
    const re=new Float64Array(end+1),im=new Float64Array(end+1);
    for(let n=0;;n++){
      const u=re[n]=Number(x)/scale,v=im[n]=Number(y)/scale;
      if(n===end||u*u+v*v>=256)return {re,im,last:n};
      const next=((x*x-y*y)>>bits)+cr;
      const product=2n*x*y;
      const folded=kind===4||(kind===3&&product<0n)?-product:product;
      y=(folded>>bits)+ci;x=next;
    }
  }
  // This disk maps into the radius-1/2 disk for all three quadratic maps.
  if(mandel&&Math.hypot(Number(cr)/scale,Number(ci)/scale)+radius<=.25)return ()=>-1;
  const ref=mandel?orbit(0n,0n):orbit(fx,fy);
  // Julia pixels start at different z values but share c. Rebase against
  // the orbit of zero, which is generally different from the camera orbit.
  const zero=mandel?ref:orbit(0n,0n);
  const smooth=(n,r)=>n+1-Math.log(.5*Math.log(r))*Math.LOG2E;

  if(kind>=3){
    // Tricorn conjugates the square. Burning Ship folds its imaginary
    // component across zero. Subtract before folding to retain tiny deltas.
    // A real 2x2 derivative also handles reflections. Stop before any
    // pixel can cross a fold, where a single derivative no longer applies.
    let start=1,xx=1,xy=0,yx=0,yy=1,error=0;
    while(start<ref.last-1){
      const u=ref.re[start],v=ref.im[start],z=Math.hypot(u,v);
      const delta=Math.hypot(xx,xy,yx,yy)*radius+error;
      if(delta>z*1e-16||z+delta>=16)break;
      if(kind===3&&delta>=Math.min(Math.abs(u),Math.abs(v)))break;
      const sign=kind===4||u*v<0?-1:1;
      const a=2*(u*xx-v*yx)+1,b=2*(u*xy-v*yy);
      const c=2*sign*(v*xx+u*yx),d=2*sign*(v*xy+u*yy)+1;
      error=2*z*error+delta*delta;
      if(error>1e-11*Math.hypot(a,b,c,d)*radius)break;
      xx=a;xy=b;yx=c;yy=d;start++;
    }
    return function folded(dx,dy){
      let x=xx*dx+xy*dy,y=yx*dx+yy*dy,m=start;
      if(ref.last===1){
        const u=ref.re[1]+x,v=ref.im[1]+y,r=u*u+v*v;
        if(r>=256)return smooth(1,r);
        x=u;y=v;m=0;
      }
      for(let n=start+1;n<=end;n++){
        const u=ref.re[m],v=ref.im[m];
        const next=(2*u+x)*x-(2*v+y)*y+dx;
        const d=2*(u*y+v*x+x*y),p=2*u*v;
        const diff=kind===4?-d:p>=0?(p+d>=0?d:-2*p-d):(p+d<=0?-d:2*p+d);
        x=next;y=diff+dy;m++;
        const a=ref.re[m]+x,b=ref.im[m]+y,r=a*a+b*b;
        if(r>=256)return smooth(n,r);
        if(r<x*x+y*y||m===ref.last){x=a;y=b;m=0}
      }
      return -1;
    };
  }

  // Skip the common linear prefix. Bound the discarded quadratic terms
  // over the entire viewport, and never skip a possible escape.
  let start=mandel?1:0,a=1,b=0,error=0;
  while(start<ref.last-1){
    const u=ref.re[start],v=ref.im[start],z=Math.hypot(u,v);
    const delta=Math.hypot(a,b)*radius+error;
    if(z+delta>=16||delta>z*1e-16)break;
    const next=2*(u*a-v*b)+(mandel?1:0),imag=2*(u*b+v*a);
    const bound=2*z*error+delta*delta;
    if(bound>1e-11*Math.hypot(next,imag)*radius)break;
    a=next;b=imag;error=bound;start++;
  }
  return function evaluate(dx,dy){
    let x=a*dx-b*dy,y=a*dy+b*dx,m=start,base=ref;
    const dcx=mandel?dx:0,dcy=mandel?dy:0;
    if(m===base.last){
      const u=base.re[m]+x,v=base.im[m]+y,r=u*u+v*v;
      if(r>=256)return smooth(m,r);
      x=u;y=v;m=0;base=zero;
    }
    for(let n=start+1;n<=end;n++){
      // Subtract the reference recurrence: dz' = (2Z + dz) dz + dc.
      const p=2*base.re[m]+x,q=2*base.im[m]+y;
      const next=p*x-q*y+dcx;
      y=p*y+q*x+dcy;x=next;m++;
      const u=base.re[m]+x,v=base.im[m]+y,r=u*u+v*v;
      if(r>=256)return smooth(n,r);
      if(r<x*x+y*y||m===base.last){
        x=u;y=v;m=0;base=zero;
      }
    }
    return -1;
  };
}

// Initialize or disable the optional WebAssembly SIMD128 kernel backend.
// Accepts a WebAssembly.Instance, WebAssembly.Module, BufferSource, or null.
function astralWasm(source){
  if(!source){renderField._w=null;return false;}
  if(typeof WebAssembly!=='object')return false;
  try{
    let inst;
    if(source instanceof WebAssembly.Instance){
      inst=source;
    }else{
      const mod=source instanceof WebAssembly.Module?source:new WebAssembly.Module(source);
      inst=new WebAssembly.Instance(mod);
    }
    const ex=inst.exports,memory=ex.memory;
    // A cached pre-band module would silently ignore the origin and seed.
    if(!ex.render_deep_escape_bands||!ex.render_escape_full_bands)return false;
    const base=(ex.get_heap_base()+15)&~15;
    const lutRPtr=base,lutGPtr=lutRPtr+4096,lutBPtr=lutGPtr+4096;
    const nTblPtr=lutBPtr+4096;
    const paramPtr=nTblPtr+2048;
    const colorTblPtr=paramPtr+1024;
    let tblId=null,tblMax=-1,tblScale=-1,tblBytes=0,lutId=null,nLutId=null;
    function ensure(bytes){
      const cur=memory.buffer.byteLength;
      if(bytes>cur)memory.grow(Math.ceil((bytes-cur)/65536));
    }
    function syncLut(id,lutR,lutG,lutB){
      if(lutId===id)return;
      ensure(colorTblPtr);
      new Float32Array(memory.buffer,lutRPtr,1024).set(lutR);
      new Float32Array(memory.buffer,lutGPtr,1024).set(lutG);
      new Float32Array(memory.buffer,lutBPtr,1024).set(lutB);
      lutId=id;
    }
    function syncNewtonTbl(id,lutR,lutG,lutB){
      syncLut(id,lutR,lutG,lutB);
      if(nLutId===id)return;
      ex.build_newton_table(lutRPtr,lutGPtr,lutBPtr,nTblPtr);
      nLutId=id;
    }
    function syncColorTbl(id,max,cScale,lutR,lutG,lutB){
      syncLut(id,lutR,lutG,lutB);
      const needLen=(Math.max(1,max)+2)*cScale+2;
      if(tblId===id&&tblScale===cScale){
        if(max<=tblMax)return needLen-2;
        if(ex.build_color_table_range){
          const oldLen=(Math.max(1,tblMax)+2)*cScale+2;
          tblBytes=(needLen*16+15)&~15;
          ensure(colorTblPtr+tblBytes);
          ex.build_color_table_range(lutRPtr,lutGPtr,lutBPtr,oldLen,needLen,cScale,colorTblPtr);
          tblMax=max;
          return needLen-2;
        }
      }
      tblBytes=(needLen*16+15)&~15;
      ensure(colorTblPtr+tblBytes);
      ex.build_color_table(lutRPtr,lutGPtr,lutBPtr,max,cScale,colorTblPtr);
      tblId=id;tblMax=max;tblScale=cScale;
      return needLen-2;
    }
    const MASK32=0xffffffffn,TWO512=1n<<512n,MIN512=-(1n<<510n),MAX512=(1n<<510n)-1n;
    function writeFP512(u32,off,val){
      let v=val<0n?TWO512+val:val;
      for(let i=0;i<16;i++){u32[off+i]=Number(v&MASK32);v>>=32n;}
    }
    renderField._w={
      ex,memory,lutRPtr,lutGPtr,lutBPtr,nTblPtr,paramPtr,colorTblPtr,
      ensure,syncLut,syncNewtonTbl,syncColorTbl,writeFP512,MIN512,MAX512,
      workBase:()=>(colorTblPtr+tblBytes+15)&~15
    };
    return true;
  }catch{
    renderField._w=null;
    return false;
  }
}

// Render a single field. This function also runs in a self-contained worker so
// that opening the site directly from disk needs neither CORS nor a server.
function renderField({id,w,h,span,cx,cy,zoom,preview=false,fx,fy,bands,rbuf,rcap}) {
  if(w<=0||h<=0)return new Uint8ClampedArray(0);
  const unit=span/(w<h?w:h);
  const invUnit=1/unit;
  const mem=renderField._c||(renderField._c={});
  let lutR,lutG,lutB;
  if(mem.lutId===id){
    lutR=mem.lutR;lutG=mem.lutG;lutB=mem.lutB;
  }else{
    const colors=fieldPalette(id);
    lutR=new Float32Array(1024);lutG=new Float32Array(1024);lutB=new Float32Array(1024);
    for(let i=0;i<1024;i++){
      const p=i*0.00390625,a=p|0,t=p-a,c0=colors[a],c1=colors[a+1];
      lutR[i]=c0[0]+(c1[0]-c0[0])*t;
      lutG[i]=c0[1]+(c1[1]-c0[1])*t;
      lutB[i]=c0[2]+(c1[2]-c0[2])*t;
    }
    mem.lutId=id;mem.lutR=lutR;mem.lutG=lutG;mem.lutB=lutB;
  }

  const wasm=arguments[0]?.evaluate?null:renderField._w;
  if(wasm){
    const {ex,memory,lutRPtr,lutGPtr,lutBPtr,nTblPtr,paramPtr,colorTblPtr,ensure,syncLut,syncNewtonTbl,syncColorTbl,writeFP512,MIN512,MAX512}=wasm;
    // Each strip descriptor contains its first row, height and grain seed.
    let totalRows=h;
    if(bands){
      totalRows=0;
      for(let i=1;i<bands.length;i+=3)totalRows+=bands[i];
    }
    const byteLen=w*totalRows*4;
    function renderBands(kernel,bandsKernel,outPtr,descPtr,...args){
      if(!bands){
        kernel(outPtr,w,h,...args,h/2,14739^0x9e3779b9);
        return new Uint8ClampedArray(memory.buffer.slice(outPtr,outPtr+byteLen));
      }
      ensure(descPtr+bands.length*4);
      new Uint32Array(memory.buffer,descPtr,bands.length).set(bands);
      bandsKernel(outPtr,w,h,...args,descPtr,bands.length/3);
      // Reuse a transferred buffer without detaching the worker's WASM memory.
      const buffer=rbuf&&rbuf.byteLength>=byteLen?rbuf:new ArrayBuffer(rcap);
      const pixels=new Uint8ClampedArray(buffer,0,byteLen);
      pixels.set(new Uint8Array(memory.buffer,outPtr,byteLen));
      return pixels;
    }
    if(id==='newton'){
      syncNewtonTbl(id,lutR,lutG,lutB);
      const outPtr=wasm.workBase();
      if(fx!==undefined){
        const Q=1n<<448n,S=2**448,orbit=[];
        const limit=80+Math.ceil(Math.log2(zoom)*5);
        let x=fx,y=fy;
        for(let n=0;n<limit;n++){
          const u=Number(x)/S,v=Number(y)/S,r=u*u+v*v;
          orbit.push([u,v]);
          if(r<1e-24||r>1e24)break;
          const den=(x*x+y*y)**2n;
          const nx=(2n*x+(x*x-y*y)*Q**3n/den)/3n;
          const ny=(2n*y-2n*x*y*Q**3n/den)/3n;
          if(Math.hypot(Number(nx-x)/S,Number(ny-y)/S)<.0000316228)break;
          x=nx;y=ny;
        }
        const orbPtr=(outPtr+byteLen+15)&~15;
        ensure(orbPtr+orbit.length*48);
        const f64=new Float64Array(memory.buffer,orbPtr,orbit.length*6);
        for(let i=0;i<orbit.length;i++){
          const a=orbit[i][0],b=orbit[i][1],r=a*a+b*b,ir=r>0?1/r:0,o=i*6;
          f64[o]=a;f64[o+1]=b;f64[o+2]=r;f64[o+3]=ir;f64[o+4]=a*ir;f64[o+5]=b*ir;
        }
        const wave=preview?0:3*Math.sin(cx*7+Math.sin(cy*8+cx));
        ex.render_deep_newton(outPtr,w,h,unit,orbPtr,orbit.length,limit,nTblPtr,wave);
      }else if(preview&&w>=8&&h>=8){
        const bufPtr=(outPtr+byteLen+15)&~15;
        ensure(bufPtr+w*h*2);
        ex.render_newton_preview(outPtr,bufPtr,w,h,cx,cy,unit,nTblPtr);
      }else{
        ensure(outPtr+byteLen);
        ex.render_newton_full(outPtr,w,h,cx,cy,unit,nTblPtr);
      }
      return new Uint8ClampedArray(memory.buffer.slice(outPtr,outPtr+byteLen));
    }
    if(id!=='tree'&&id!=='sierpinski'&&id!=='fern'){
      const kind=id==='mandelbrot'?0:id==='dendrite'?1:id==='julia'?2:id==='burning-ship'?3:4;
      const max=100+Math.round(Math.log2(zoom)*18);
      const cScale=preview?16:32;
      const maxIdx=syncColorTbl(id,max,cScale,lutR,lutG,lutB);
      const outPtr=wasm.workBase();
      if(fx!==undefined){
        const scale=2**448,mandel=kind===0||kind>=3;
        const radius=Math.hypot(w,h)*unit/2;
        const wave=preview?0:3*Math.sin(cx*7+Math.sin(cy*8+cx));
        if(!bands&&mandel&&Math.hypot(Number(fx)/scale,Number(fy)/scale)+radius<=.25){
          ensure(outPtr+byteLen);
          ex.fill_deep_interior(outPtr,w,h,wave);
          return new Uint8ClampedArray(memory.buffer.slice(outPtr,outPtr+byteLen));
        }
        if(fx>=MIN512&&fx<=MAX512&&fy>=MIN512&&fy<=MAX512){
          const end=max-1;
          const orbBytes=((end+2)*16+15)&~15;
          const orb1Ptr=outPtr;
          const orb2Ptr=orb1Ptr+orbBytes;
          const orbEnd=mandel?orb2Ptr:orb2Ptr+orbBytes;
          const pxOutPtr=orbEnd;
          const descPtr=(pxOutPtr+byteLen+15)&~15;
          ensure(descPtr+64);
          const u32=new Uint32Array(memory.buffer,paramPtr,80);
          const cr=mandel?fx:BigInt((kind===1?-.8:-.4)*scale);
          const ci=mandel?fy:BigInt((kind===1?.156:.6)*scale);
          if(mandel){
            u32.fill(0,0,32);
          }else{
            writeFP512(u32,0,fx);
            writeFP512(u32,16,fy);
          }
          writeFP512(u32,32,cr);
          writeFP512(u32,48,ci);
          const refLast=ex.compute_deep_orbit(kind,paramPtr,paramPtr+64,paramPtr+128,paramPtr+192,end,orb1Ptr);
          let zeroPtr=orb1Ptr,zLast=refLast;
          if(!mandel){
            u32.fill(0,64,80);
            zLast=ex.compute_deep_orbit(kind,paramPtr+256,paramPtr+256,paramPtr+128,paramPtr+192,end,orb2Ptr);
            zeroPtr=orb2Ptr;
          }
          return renderBands(ex.render_deep_escape,ex.render_deep_escape_bands,pxOutPtr,descPtr,unit,radius,kind,end,orb1Ptr,refLast,zeroPtr,zLast,cScale,colorTblPtr,maxIdx,wave);
        }
      }else if(preview&&w>=8&&h>=8){
        const cntPtr=(outPtr+byteLen+15)&~15;
        ensure(cntPtr+byteLen);
        ex.render_escape_preview(outPtr,cntPtr,w,h,cx,cy,unit,max,kind,cScale,colorTblPtr,maxIdx);
        return new Uint8ClampedArray(memory.buffer.slice(outPtr,outPtr+byteLen));
      }else{
        const descPtr=(outPtr+byteLen+15)&~15;
        ensure(descPtr+64);
        return renderBands(ex.render_escape_full,ex.render_escape_full_bands,outPtr,descPtr,cx,cy,unit,max,kind,cScale,colorTblPtr,maxIdx);
      }
    }
  }

  if(bands)throw new Error("WASM bands unavailable");
  const pixels=wasm&&(id==='fern'||id==='sierpinski')?null:new Uint8ClampedArray(w*h*4);

  // Separate pure helpers keep each hot loop small and monomorphic for JITs.
  function fillBg(pxs,w,h,cx,cy,unit,preview){
    let s=14739^0x9e3779b9;
    const hw=w*0.5,hh=h*0.5;
    if(preview){
      for(let i=0,n=w*h;i<n;i++){
        s^=s<<13;s^=s>>>17;s^=s<<5;
        const base=7+((s&1023)*0.009765625-5),k=i<<2;
        pxs[k]=base;pxs[k+1]=base+3;pxs[k+2]=base+10;pxs[k+3]=255;
      }
      return;
    }
    const sinStep=unit<0.015?4:1,invStep=1/sinStep;
    for(let y=0;y<h;y++){
      const py=cy+(y-hh)*unit,py8=py*8;
      let k=y*w*4;
      if(sinStep===1){
        for(let x=0;x<w;x++,k+=4){
          const px=cx+(x-hw)*unit;
          s^=s<<13;s^=s>>>17;s^=s<<5;
          const base=7+((s&1023)*0.009765625-5)+3*Math.sin(px*7+Math.sin(py8+px));
          pxs[k]=base;pxs[k+1]=base+3;pxs[k+2]=base+10;pxs[k+3]=255;
        }
      }else{
        let px0=cx-hw*unit,w0=3*Math.sin(px0*7+Math.sin(py8+px0));
        for(let x=0;x<w;){
          const nx=x+sinStep<w?x+sinStep:w;
          const px1=cx+(nx-hw)*unit,w1=3*Math.sin(px1*7+Math.sin(py8+px1));
          const dw=(w1-w0)*(nx-x===sinStep?invStep:1/(nx-x));
          let wave=w0;
          for(;x<nx;x++,k+=4,wave+=dw){
            s^=s<<13;s^=s>>>17;s^=s<<5;
            const base=7+((s&1023)*0.009765625-5)+wave;
            pxs[k]=base;pxs[k+1]=base+3;pxs[k+2]=base+10;pxs[k+3]=255;
          }
          w0=w1;
        }
      }
    }
  }

  function applyHits(pxs,hits,lutR,lutG,lutB){
    for(let i=0,n=hits.length;i<n;i++){
      const hi=hits[i];
      if(!hi)continue;
      const glow=Math.min(1,Math.log1p(hi)*0.34);
      const ci=(450+570*glow)|0,k=i<<2;
      pxs[k]+=lutR[ci]*glow;
      pxs[k+1]+=lutG[ci]*glow;
      pxs[k+2]+=lutB[ci]*glow;
    }
  }

  // Descend only into visible copies. Keep translations camera-relative in
  // fixed point until a whole subtree is small enough to sample in pixels.
  function deepGeometry(hits){
    const Q=1n<<448n,S=2**448,pixel=S*unit;
    const fixed=n=>BigInt(n*S),abs=n=>n<0n?-n:n;
    const W=fixed(w*unit/2),H=fixed(h*unit/2);
    const px=n=>Number(n)/pixel;
    function dot(x,y,str){
      if(x>=0&&x<w&&y>=0&&y<h)hits[(y|0)*w+(x|0)]+=str;
    }
    // Clip long branches before conversion, even when their endpoints
    // are millions of viewport widths away.
    function segment(x,y,dx,dy){
      if(abs(x)>W+abs(dx)||abs(y)>H+abs(dy))return;
      let lo=0n,hi=Q;
      for(const [p,d,r] of [[x,dx,W],[y,dy,H]]){
        if(!d)continue;
        let a=(-r-p)*Q/d,b=(r-p)*Q/d;
        if(a>b)[a,b]=[b,a];
        if(a>lo)lo=a;if(b<hi)hi=b;
      }
      if(lo>=hi)return;
      const u=px(x+dx*lo/Q)+w/2,v=px(y+dy*lo/Q)+h/2;
      const du=px(dx*(hi-lo)/Q),dv=px(dy*(hi-lo)/Q);
      const steps=Math.ceil(Math.hypot(du,dv)*2);
      for(let i=0;i<steps;i++)dot(u+du*i/steps,v+dv*i/steps,1.4);
    }
    if(id==='tree'){
      const stack=[[-fx,fixed(1.2)-fy,fixed(.86),0,0]];
      const cutoff=fixed(span*.0025);
      let visited=0;
      while(stack.length&&visited++<60000){
        const [x,y,len,angle,depth]=stack.pop();
        if(abs(x)>W+len*4n||abs(y)>H+len*4n)continue;
        const theta=angle*Math.PI/180;
        const dx=len*fixed(Math.sin(theta))/Q,dy=-len*fixed(Math.cos(theta))/Q;
        segment(x,y,dx,dy);
        if(len<cutoff)continue;
        // Keep the original first 12 forks, continuing at the last angle.
        const spread=Math.max(30,52-2*depth);
        for(const sign of [-1,1])stack.push([x+dx,y+dy,len*685n/1000n,angle+sign*spread,depth+1]);
      }
      return;
    }
    const fern=id==='fern';
    // Each map stores the two affine rows (hundredths) and its probability.
    const maps=fern?[[0,0,0,0,16,0,.01],[85,4,0,-4,85,160,.85],
      [20,-26,0,23,22,160,.07],[-15,28,0,26,24,44,.07]]:
      [[50,0,-68,0,50,56,1/3],[50,0,68,0,50,56,1/3],[50,0,0,0,50,-62,1/3]];
    const transforms=maps.map(row=>row.slice(0,6).map(BigInt));
    const stack=[fern?[fixed(.245),0n,fixed(-.0392)-fx,0n,fixed(-.245),fixed(1.225)-fy,0]:
      [Q,0n,-fx,0n,Q,-fy,0]];
    const leaves=[];
    let peak=-Infinity,visited=0;
    const cutoff=fixed(span*(fern ? .22:.65));
    while(stack.length&&visited++<30000){
      const [a,b,e,c,d,f,logP]=stack.pop();
      const rx=fern?3n*abs(a)+5n*abs(b):2n*(abs(a)+abs(b));
      const ry=fern?3n*abs(c)+5n*abs(d):2n*(abs(c)+abs(d));
      if(abs(e+(fern?5n*b:0n))>W+rx||abs(f+(fern?5n*d:0n))>H+ry)continue;
      if(rx<cutoff&&ry<cutoff){
        leaves.push([px(a),px(b),px(e)+w/2,px(c),px(d),px(f)+h/2,logP]);
        peak=Math.max(peak,logP);continue;
      }
      for(let j=0;j<maps.length;j++){
        const [u,v,x,r,s,y]=transforms[j];
        if(fern&&j===0){segment(e,f,b*16n/10n,d*16n/10n);continue}
        stack.push([(a*u+b*r)/100n,(a*v+b*s)/100n,e+(a*x+b*y)/100n,
          (c*u+d*r)/100n,(c*v+d*s)/100n,f+(c*x+d*y)/100n,logP+Math.log(maps[j][6])]);
      }
    }
    let total=0;
    for(const leaf of leaves)total+=Math.exp(leaf[6]-peak);
    let seed=29173,x=0,y=0;
    const samples=Math.min(preview?160000:2400000,w*h*3);
    if(wasm){
      const {ex,memory,ensure}=wasm;
      const hitsPtr=hits.byteOffset,leavesPtr=(hitsPtr+hits.byteLength+15)&~15;
      const nL=leaves.length;
      if(nL>0&&total>0){
        ensure(leavesPtr+nL*56);
        const lf=new Float64Array(memory.buffer,leavesPtr,nL*7);
        for(let i=0;i<nL;i++){
          const L=leaves[i],o=i*7;
          lf[o]=L[0];lf[o+1]=L[1];lf[o+2]=L[2];lf[o+3]=L[3];lf[o+4]=L[4];lf[o+5]=L[5];
          lf[o+6]=Math.round(samples*Math.exp(L[6]-peak)/total);
        }
        ex.sample_deep_ifs(hitsPtr,w,h,fern?1:0,leavesPtr,nL);
      }
      return;
    }
    for(const [a,b,e,c,d,f,p] of leaves){
      const count=Math.round(samples*Math.exp(p-peak)/total);
      for(let i=0;i<count;i++){
        seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
        const t=(seed>>>0)/4294967296;
        const m=maps[fern?(t<.01?0:t<.86?1:t<.93?2:3):Math.floor(t*3)];
        const nx=(m[0]*x+m[1]*y+m[2])/100;
        y=(m[3]*x+m[4]*y+m[5])/100;x=nx;
        dot(a*x+b*y+e,c*x+d*y+f,fern ? .7:.3);
      }
    }
  }

  function renderTree(hits,w,h,cx,cy,unit,invUnit,preview){
    let s=29173^0x9e3779b9;
    const hw=w*0.5,hh=h*0.5,ox=hw-cx*invUnit,oy=hh-cy*invUnit;
    const minX=cx-hw*unit,maxX=cx+hw*unit,minY=cy-hh*unit,maxY=cy+hh*unit;
    const reach=new Float64Array(13);
    for(let d=0;d<=12;d++)reach[d]=(1-Math.pow(0.685,d+1))/0.315+0.025;
    const deg=Math.PI/180,density=preview?1.5:3;
    const stX=new Float64Array(64),stY=new Float64Array(64),stA=new Float64Array(64),stL=new Float64Array(64);
    const stD=new Int32Array(64);
    stX[0]=0;stY[0]=1.2;stA[0]=0;stL[0]=0.86;stD[0]=12;
    let top=1;
    while(top>0){
      top--;
      const x=stX[top],y=stY[top],angle=stA[top],len=stL[top],depth=stD[top];
      const r=len*reach[depth];
      if(x+r<minX||x-r>maxX||y+r<minY||y-r>maxY)continue;
      const dx=Math.sin(angle)*len,dy=-Math.cos(angle)*len;
      const x2=x+dx,y2=y+dy,pad=len*0.02+unit;
      const bx0=x<x2?x:x2,bx1=x<x2?x2:x,by0=y<y2?y:y2,by1=y<y2?y2:y;
      if(bx1+pad>=minX&&bx0-pad<=maxX&&by1+pad>=minY&&by0-pad<=maxY){
        const fullCount=Math.ceil(len*invUnit*3);
        const count=preview?Math.max(1,Math.ceil(len*invUnit*density)):fullCount;
        const str=preview?0.9*(fullCount/count):0.9;
        let t0=0,t1=1;
        if(dx!==0){
          let a=(minX-pad-x)/dx,b=(maxX+pad-x)/dx;
          if(a>b){const t=a;a=b;b=t;}
          if(a>t0)t0=a;if(b<t1)t1=b;
        }
        if(dy!==0){
          let a=(minY-pad-y)/dy,b=(maxY+pad-y)/dy;
          if(a>b){const t=a;a=b;b=t;}
          if(a>t0)t0=a;if(b<t1)t1=b;
        }
        if(t0<=t1){
          const i0=Math.max(0,Math.floor(t0*count));
          const i1=Math.min(count-1,Math.ceil(t1*count));
          const invC=1/count,dpx=dx*invUnit*invC,dpy=dy*invUnit*invC;
          let px=x*invUnit+ox+dpx*i0,py=y*invUnit+oy+dpy*i0;
          const jit=len*0.035*invUnit;
          for(let i=i0;i<=i1;i++,px+=dpx,py+=dpy){
            s^=s<<13;s^=s>>>17;s^=s<<5;
            const off=((s&1023)*0.0009765625-0.5)*jit;
            const fx=px+off,fy=py+off;
            if(fx>=0&&fx<w&&fy>=0&&fy<h)hits[(fy|0)*w+(fx|0)]+=str;
          }
        }
      }
      if(depth>0){
        const sp=(28+depth*2)*deg,nlen=len*0.685,nd=depth-1;
        stX[top]=x2;stY[top]=y2;stA[top]=angle-sp;stL[top]=nlen;stD[top]=nd;top++;
        stX[top]=x2;stY[top]=y2;stA[top]=angle+sp;stL[top]=nlen;stD[top]=nd;top++;
      }
    }
  }

  function renderSierpinski(hits,w,h,cx,cy,unit,invUnit,zoom,preview){
    let s=29173^0x9e3779b9;
    const hw=w*0.5,hh=h*0.5;
    const minX=cx-hw*unit,maxX=cx+hw*unit,minY=cy-hh*unit,maxY=cy+hh*unit;
    const vx=[-0.68,0.68,0],vy=[0.56,0.56,-0.62];
    const leaves=[];
    const maxDepth=zoom>1.15?6:0;
    const stack=[0,0,1,1,0];
    while(stack.length){
      const depth=stack.pop(),prob=stack.pop(),sc=stack.pop(),ty=stack.pop(),tx=stack.pop();
      const x0=tx-1.36*sc,x1=tx+1.36*sc,y0=ty-1.24*sc,y1=ty+1.12*sc;
      if(x1<minX||x0>maxX||y1<minY||y0>maxY)continue;
      if(depth>=maxDepth||(x0>=minX&&x1<=maxX&&y0>=minY&&y1<=maxY)){
        leaves.push(tx,ty,sc,prob);
        continue;
      }
      const nsc=sc*0.5,np=prob/3,nd=depth+1;
      for(let j=0;j<3;j++)stack.push(tx+vx[j]*sc,ty+vy[j]*sc,nsc,np,nd);
    }
    let visProb=0;
    for(let i=3;i<leaves.length;i+=4)visProb+=leaves[i];
    if(visProb<=0)return;
    const baseTotal=Math.min(8000000,w*h*5*zoom);
    const exactTotal=baseTotal*visProb;
    const budget=preview?Math.min(exactTotal,Math.max(40000,Math.min(200000,w*h*2.0))):exactTotal;
    const boost=budget<exactTotal?exactTotal/budget:1;
    const str=0.3*(boost>1?Math.pow(boost,0.75):1);
    if(wasm){
      const {ex,memory,ensure}=wasm;
      const hitsPtr=hits.byteOffset,leavesPtr=(hitsPtr+hits.byteLength+15)&~15;
      const invVis=budget/visProb,nL=leaves.length>>2;
      ensure(leavesPtr+nL*32);
      const lf=new Float64Array(memory.buffer,leavesPtr,nL*4);
      let cnt=0;
      for(let i=0;i<leaves.length;i+=4){
        const steps=Math.round(leaves[i+3]*invVis);
        if(steps<=0)continue;
        const o=cnt*4;
        lf[o]=leaves[i+2]*invUnit;lf[o+1]=(leaves[i]-cx)*invUnit+hw;lf[o+2]=(leaves[i+1]-cy)*invUnit+hh;lf[o+3]=steps;
        cnt++;
      }
      if(cnt>0)ex.sample_sierpinski_shallow(hitsPtr,w,h,str,leavesPtr,cnt);
      return;
    }
    let x=0,y=0;
    for(let i=0;i<24;i++){
      s^=s<<13;s^=s>>>17;s^=s<<5;
      const u=s>>>0;
      x=x*0.5+(u<1431655765?-0.68:u<2863311531?0.68:0);
      y=y*0.5+(u<2863311531?0.56:-0.62);
    }
    const invVis=budget/visProb;
    for(let i=0;i<leaves.length;i+=4){
      const tx=leaves[i],ty=leaves[i+1],sc=leaves[i+2],prob=leaves[i+3];
      const steps=Math.round(prob*invVis);
      if(steps<=0)continue;
      const sx=sc*invUnit,lx=(tx-cx)*invUnit+hw,ly=(ty-cy)*invUnit+hh;
      for(let step=0;step<steps;step++){
        s^=s<<13;s^=s>>>17;s^=s<<5;
        const u=s>>>0;
        if(u<1431655765){x=x*0.5-0.68;y=y*0.5+0.56;}
        else if(u<2863311531){x=x*0.5+0.68;y=y*0.5+0.56;}
        else{x=x*0.5;y=y*0.5-0.62;}
        const fx=x*sx+lx,fy=y*sx+ly;
        if(fx>=0&&fx<w&&fy>=0&&fy<h)hits[(fy|0)*w+(fx|0)]+=str;
      }
    }
  }

  function renderFern(hits,w,h,cx,cy,invUnit,zoom,preview){
    let s=29173^0x9e3779b9;
    const hw=w*0.5,hh=h*0.5;
    const fa=[0,0.85,0.2,-0.15],fb=[0,0.04,-0.26,0.28],fe=[0,0,0,0];
    const fc=[0,-0.04,0.23,0.26],fd=[0.16,0.85,0.22,0.24],ff=[0,1.6,1.6,0.44];
    const fp=[0.01,0.85,0.07,0.07];
    const s0=0.245*invUnit;
    const root={a:s0,b:0,e:(-0.0392-cx)*invUnit+hw,c:0,d:-s0,f:(1.225-cy)*invUnit+hh,p:1};
    const done=[],partial=[];
    {
      const n=root;
      const x0=(n.a<0?n.a*2.7:n.a*-2.2)+(n.b<0?n.b*10:0)+n.e;
      const x1=(n.a<0?n.a*-2.2:n.a*2.7)+(n.b<0?0:n.b*10)+n.e;
      const y0=(n.c<0?n.c*2.7:n.c*-2.2)+(n.d<0?n.d*10:0)+n.f;
      const y1=(n.c<0?n.c*-2.2:n.c*2.7)+(n.d<0?0:n.d*10)+n.f;
      if(!(x1<0||x0>=w||y1<0||y0>=h)){
        if((x0>=0&&x1<w&&y0>=0&&y1<h)||zoom<=1.15)done.push(root);
        else partial.push(root);
      }
    }
    let splits=0;
    while(partial.length&&splits<120){
      let best=0;
      for(let i=1;i<partial.length;i++)if(partial[i].p>partial[best].p)best=i;
      const n=partial[best];
      if(n.p<0.0008)break;
      partial[best]=partial[partial.length-1];partial.pop();
      splits++;
      for(let j=0;j<4;j++){
        const ca=n.a*fa[j]+n.b*fc[j],cb=n.a*fb[j]+n.b*fd[j],ce=n.a*fe[j]+n.b*ff[j]+n.e;
        const cc=n.c*fa[j]+n.d*fc[j],cd=n.c*fb[j]+n.d*fd[j],cf=n.c*fe[j]+n.d*ff[j]+n.f;
        const x0=(ca<0?ca*2.7:ca*-2.2)+(cb<0?cb*10:0)+ce;
        const x1=(ca<0?ca*-2.2:ca*2.7)+(cb<0?0:cb*10)+ce;
        const y0=(cc<0?cc*2.7:cc*-2.2)+(cd<0?cd*10:0)+cf;
        const y1=(cc<0?cc*-2.2:cc*2.7)+(cd<0?0:cd*10)+cf;
        if(x1<0||x0>=w||y1<0||y0>=h)continue;
        const child={a:ca,b:cb,e:ce,c:cc,d:cd,f:cf,p:n.p*fp[j]};
        if(x0>=0&&x1<w&&y0>=0&&y1<h)done.push(child);
        else partial.push(child);
      }
    }
    for(let i=0;i<partial.length;i++)done.push(partial[i]);
    let visProb=0;
    for(let i=0;i<done.length;i++)visProb+=done[i].p;
    if(visProb<=0)return;
    const baseTotal=Math.min(8000000,w*h*5*zoom);
    const exactTotal=baseTotal*visProb;
    const budget=preview?Math.min(exactTotal,Math.max(50000,Math.min(240000,w*h*2.4))):exactTotal;
    const boost=budget<exactTotal?exactTotal/budget:1;
    const str=0.7*(boost>1?Math.pow(boost,0.65):1);
    if(wasm){
      const {ex,memory,ensure}=wasm;
      const hitsPtr=hits.byteOffset,leavesPtr=(hitsPtr+hits.byteLength+15)&~15;
      const invVis=budget/visProb,nL=done.length;
      ensure(leavesPtr+nL*56);
      const lf=new Float64Array(memory.buffer,leavesPtr,nL*7);
      let cnt=0;
      for(let i=0;i<nL;i++){
        const L=done[i],steps=Math.round(L.p*invVis);
        if(steps<=0)continue;
        const o=cnt*7;
        lf[o]=L.a;lf[o+1]=L.b;lf[o+2]=L.e;lf[o+3]=L.c;lf[o+4]=L.d;lf[o+5]=L.f;lf[o+6]=steps;
        cnt++;
      }
      if(cnt>0)ex.sample_fern_shallow(hitsPtr,w,h,str,leavesPtr,cnt);
      return;
    }
    let x=0,y=0;
    for(let i=0;i<24;i++){
      s^=s<<13;s^=s>>>17;s^=s<<5;
      const u=s>>>0,old=x;
      if(u<3693671875){
        if(u>=42949673){x=0.85*x+0.04*y;y=-0.04*old+0.85*y+1.6;}
        else{x=0;y*=0.16;}
      }else if(u<3994319585){x=0.2*x-0.26*y;y=0.23*old+0.22*y+1.6;}
      else{x=-0.15*x+0.28*y;y=0.26*old+0.24*y+0.44;}
    }
    const invVis=budget/visProb;
    for(let i=0;i<done.length;i++){
      const leaf=done[i];
      const steps=Math.round(leaf.p*invVis);
      if(steps<=0)continue;
      const a=leaf.a,b=leaf.b,e=leaf.e,c=leaf.c,d=leaf.d,f=leaf.f;
      for(let step=0;step<steps;step++){
        s^=s<<13;s^=s>>>17;s^=s<<5;
        const u=s>>>0,old=x;
        if(u<3693671875){
          if(u>=42949673){x=0.85*x+0.04*y;y=-0.04*old+0.85*y+1.6;}
          else{x=0;y*=0.16;}
        }else if(u<3994319585){x=0.2*x-0.26*y;y=0.23*old+0.22*y+1.6;}
        else{x=-0.15*x+0.28*y;y=0.26*old+0.24*y+0.44;}
        const fx=a*x+b*y+e,fy=c*x+d*y+f;
        if(fx>=0&&fx<w&&fy>=0&&fy<h)hits[(fy|0)*w+(fx|0)]+=str;
      }
    }
  }

  if(id==='tree'||id==='sierpinski'||id==='fern'){
    if(wasm&&(id==='sierpinski'||id==='fern')){
      const {ex,memory,lutRPtr,lutGPtr,lutBPtr,ensure,syncLut}=wasm;
      syncLut(id,lutR,lutG,lutB);
      const byteLen=w*h*4;
      const outPtr=wasm.workBase();
      const hitsPtr=(outPtr+byteLen+15)&~15;
      const leavesPtr=(hitsPtr+byteLen+15)&~15;
      ensure(leavesPtr);
      ex.fill_bg(outPtr,w,h,cx,cy,unit,preview?1:0);
      const hitsView=new Float32Array(memory.buffer,hitsPtr,w*h);
      hitsView.fill(0);
      if(fx!==undefined)deepGeometry(hitsView);
      else if(id==='sierpinski')renderSierpinski(hitsView,w,h,cx,cy,unit,invUnit,zoom,preview);
      else renderFern(hitsView,w,h,cx,cy,invUnit,zoom,preview);
      ex.apply_hits(outPtr,hitsPtr,w*h,lutRPtr,lutGPtr,lutBPtr);
      return new Uint8ClampedArray(memory.buffer.slice(outPtr,outPtr+byteLen));
    }
    fillBg(pixels,w,h,cx,cy,unit,preview);
    const hits=new Float32Array(w*h);
    if(fx!==undefined)deepGeometry(hits);
    else if(id==='tree')renderTree(hits,w,h,cx,cy,unit,invUnit,preview);
    else if(id==='sierpinski')renderSierpinski(hits,w,h,cx,cy,unit,invUnit,zoom,preview);
    else renderFern(hits,w,h,cx,cy,invUnit,zoom,preview);
    applyHits(pixels,hits,lutR,lutG,lutB);
    return pixels;
  }

  // Newton iteration for z³ = 1, expressed using 1/z².
  function evalNewtonPt(px,py){
    let u=px,v=py,n=0;
    const third=0.3333333333333333;
    for(;n<39;n++){
      const a=u*u-v*v,b=2*u*v,invD=1/(a*a+b*b+1e-20);
      const du=(a*invD-u)*third,dv=(-b*invD-v)*third;
      u+=du;v+=dv;
      if(du*du+dv*dv<1e-9)break;
    }
    return (u>0?0:v>0?40:80)+n;
  }

  // N(z) = (2z + 1/z²)/3. Follow a fixed-point reference until
  // the pixel separates enough to finish with ordinary complex numbers.
  function deepNewton(){
    const Q=1n<<448n,S=2**448,orbit=[];
    const limit=80+Math.ceil(Math.log2(zoom)*5);
    let x=fx,y=fy;
    for(let n=0;n<limit;n++){
      const u=Number(x)/S,v=Number(y)/S,r=u*u+v*v;
      orbit.push([u,v]);
      if(r<1e-24||r>1e24)break;
      const den=(x*x+y*y)**2n;
      const nx=(2n*x+(x*x-y*y)*Q**3n/den)/3n;
      const ny=(2n*y-2n*x*y*Q**3n/den)/3n;
      if(Math.hypot(Number(nx-x)/S,Number(ny-y)/S)<.0000316228)break;
      x=nx;y=ny;
    }
    function basin(dx,dy){
      let n=0;
      for(;n<orbit.length-1;n++){
        const [a,b]=orbit[n],r=a*a+b*b;
        if(dx*dx+dy*dy>1e-10*r)break;
        // Difference of reciprocal squares, factored to avoid cancellation.
        const u=a+dx,v=b+dy,t=u*u+v*v;
        const p=(a*u-b*v)/(r*t),q=-(a*v+b*u)/(r*t);
        const f=(a/r+u/t),g=-(b/r+v/t);
        const re=(2-p*f+q*g)/3,im=-(p*g+q*f)/3;
        const next=re*dx-im*dy;
        dy=re*dy+im*dx;dx=next;
      }
      let u=orbit[n][0]+dx,v=orbit[n][1]+dy;
      for(;n<limit;n++){
        const mag=Math.max(Math.abs(u),Math.abs(v));
        if(!mag)break;
        if(mag>1e10){
          const skip=Math.ceil(Math.log(mag/1e9)/Math.log(1.5)),scale=(2/3)**skip;
          u*=scale;v*=scale;n+=skip-1;continue;
        }
        const r=u*u+v*v,a=u/r,b=v/r;
        const du=(a*a-b*b-u)/3,dv=(-2*a*b-v)/3;
        u+=du;v+=dv;
        if(du*du+dv*dv<1e-9)break;
      }
      return (u>0?0:v>0?40:80)+n%40;
    }
    return basin;
  }

  function renderNewton(pxs,w,h,cx,cy,unit,lutR,lutG,lutB,preview){
    const hw=w*0.5,hh=h*0.5;
    const nR=new Float32Array(120),nG=new Float32Array(120),nB=new Float32Array(120);
    for(let n=0;n<40;n++){
      let val=0.5+0.5*Math.cos(n*1.33);
      if(val<0)val=0;else if(val>1)val=1;
      const ci=(val*1023+0.5)|0,lv=Math.min(1,(n+1)*0.084);
      const r=lutR[ci]*lv,g=lutG[ci]*lv,b=lutB[ci]*lv;
      nR[n]=r;nG[n]=g;nB[n]=b;
      nR[40+n]=r;nG[40+n]=g*0.47;nB[40+n]=b;
      nR[80+n]=r;nG[80+n]=g;nB[80+n]=b*1.75;
    }
    let s=14739^0x9e3779b9;
    if(fx!==undefined){
      const basin=deepNewton();
      const wave=preview?0:3*Math.sin(cx*7+Math.sin(cy*8+cx));
      for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k+=4){
        const c=basin((x-hw)*unit,(y-hh)*unit);
        s^=s<<13;s^=s>>>17;s^=s<<5;
        const base=7+((s&1023)*0.009765625-5)+wave;
        pxs[k]=base+nR[c];pxs[k+1]=base+3+nG[c];pxs[k+2]=base+10+nB[c];pxs[k+3]=255;
      }
      return;
    }
    if(preview&&w>=8&&h>=8){
      const buf=new Int16Array(w*h);
      buf.fill(-1);
      for(let y0=0;y0<h;y0+=4){
        const y1=y0+4<h?y0+4:h-1,yEnd=y0+4<h?y0+4:h;
        for(let x0=0;x0<w;x0+=4){
          const x1=x0+4<w?x0+4:w-1,xEnd=x0+4<w?x0+4:w;
          const i00=y0*w+x0,i10=y0*w+x1,i01=y1*w+x0,i11=y1*w+x1;
          let c00=buf[i00];if(c00<0){c00=evalNewtonPt(cx+(x0-hw)*unit,cy+(y0-hh)*unit);buf[i00]=c00;}
          let c10=buf[i10];if(c10<0){c10=evalNewtonPt(cx+(x1-hw)*unit,cy+(y0-hh)*unit);buf[i10]=c10;}
          let c01=buf[i01];if(c01<0){c01=evalNewtonPt(cx+(x0-hw)*unit,cy+(y1-hh)*unit);buf[i01]=c01;}
          let c11=buf[i11];if(c11<0){c11=evalNewtonPt(cx+(x1-hw)*unit,cy+(y1-hh)*unit);buf[i11]=c11;}
          if(c00===c10&&c00===c01&&c00===c11){
            const xm=(x0+x1)>>1,ym=(y0+y1)>>1,im=ym*w+xm;
            let cm=buf[im];if(cm<0){cm=evalNewtonPt(cx+(xm-hw)*unit,cy+(ym-hh)*unit);buf[im]=cm;}
            if(cm===c00){
              for(let y=y0;y<yEnd;y++){const row=y*w;for(let x=x0;x<xEnd;x++)buf[row+x]=c00;}
              continue;
            }
          }
          for(let sy=y0;sy<yEnd;sy+=2){
            const sy1=sy+2<h?sy+2:h-1,syEnd=sy+2<yEnd?sy+2:yEnd;
            for(let sx=x0;sx<xEnd;sx+=2){
              const sx1=sx+2<w?sx+2:w-1,sxEnd=sx+2<xEnd?sx+2:xEnd;
              const j0=sy*w+sx,j1=sy*w+sx1,j2=sy1*w+sx,j3=sy1*w+sx1;
              let a0=buf[j0];if(a0<0){a0=evalNewtonPt(cx+(sx-hw)*unit,cy+(sy-hh)*unit);buf[j0]=a0;}
              let a1=buf[j1];if(a1<0){a1=evalNewtonPt(cx+(sx1-hw)*unit,cy+(sy-hh)*unit);buf[j1]=a1;}
              let a2=buf[j2];if(a2<0){a2=evalNewtonPt(cx+(sx-hw)*unit,cy+(sy1-hh)*unit);buf[j2]=a2;}
              let a3=buf[j3];if(a3<0){a3=evalNewtonPt(cx+(sx1-hw)*unit,cy+(sy1-hh)*unit);buf[j3]=a3;}
              if(a0===a1&&a0===a2&&a0===a3){
                for(let y=sy;y<syEnd;y++){const row=y*w;for(let x=sx;x<sxEnd;x++)buf[row+x]=a0;}
              }else{
                for(let y=sy;y<syEnd;y++){
                  const py=cy+(y-hh)*unit,row=y*w;
                  for(let x=sx;x<sxEnd;x++){
                    if(buf[row+x]<0)buf[row+x]=evalNewtonPt(cx+(x-hw)*unit,py);
                  }
                }
              }
            }
          }
        }
      }
      for(let i=0,n=w*h;i<n;i++){
        s^=s<<13;s^=s>>>17;s^=s<<5;
        const c=buf[i],k=i<<2,base=7+((s&1023)*0.009765625-5);
        pxs[k]=base+nR[c];pxs[k+1]=base+3+nG[c];pxs[k+2]=base+10+nB[c];pxs[k+3]=255;
      }
      return;
    }
    const sinStep=unit<0.015?4:1,invStep=1/sinStep;
    for(let y=0;y<h;y++){
      const py=cy+(y-hh)*unit,py8=py*8;
      let k=y*w*4,px0=cx-hw*unit,w0=3*Math.sin(px0*7+Math.sin(py8+px0));
      for(let x=0;x<w;){
        const nx=sinStep===1?x+1:(x+sinStep<w?x+sinStep:w);
        let wave=w0,dw=0;
        if(sinStep>1){
          const px1=cx+(nx-hw)*unit,w1=3*Math.sin(px1*7+Math.sin(py8+px1));
          dw=(w1-w0)*(nx-x===sinStep?invStep:1/(nx-x));
          w0=w1;
        }else{
          const pxc=cx+(x-hw)*unit;
          wave=3*Math.sin(pxc*7+Math.sin(py8+pxc));
        }
        for(;x<nx;x++,k+=4,wave+=dw){
          const c=evalNewtonPt(cx+(x-hw)*unit,py);
          s^=s<<13;s^=s>>>17;s^=s<<5;
          const base=7+((s&1023)*0.009765625-5)+wave;
          pxs[k]=base+nR[c];pxs[k+1]=base+3+nG[c];pxs[k+2]=base+10+nB[c];pxs[k+3]=255;
        }
      }
    }
  }

  if(id==='newton'){
    renderNewton(pixels,w,h,cx,cy,unit,lutR,lutG,lutB,preview);
    return pixels;
  }

  // Smooth escape counts give the spirals a continuous surface. Thin contour
  // lines pick out the repeated folds, like the hatching of an engraved plate.
  function evalMandel(px,py,max){
    const xm=px-0.25,py2=py*py,q=xm*xm+py2;
    if(q*(q+xm)<=0.25*py2||(px+1)*(px+1)+py2<=0.0625)return -1;
    let u=0,v=0,u2=0,v2=0,n=0;
    const limMax=max-1,lim=limMax<32?limMax:32;
    for(;n<lim;n++){
      v=2*u*v+py;u=u2-v2+px;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    }
    let ou=u,ov=v,period=16,step=0;
    for(;n<limMax;n++){
      v=2*u*v+py;u=u2-v2+px;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
      if(Math.abs(u-ou)<1e-12&&Math.abs(v-ov)<1e-12)return -1;
      if(++step===period){ou=u;ov=v;step=0;period<<=1;}
    }
    return -1;
  }
  function evalJulia(px,py,max,jx,jy){
    let u=px,v=py,u2=u*u,v2=v*v;
    if(u2+v2>=256)return 1-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    let n=0;
    const limMax=max-1,lim=limMax<32?limMax:32;
    for(;n<lim;n++){
      v=2*u*v+jy;u=u2-v2+jx;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    }
    let ou=u,ov=v,period=16,step=0;
    for(;n<limMax;n++){
      v=2*u*v+jy;u=u2-v2+jx;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
      if(Math.abs(u-ou)<1e-12&&Math.abs(v-ov)<1e-12)return -1;
      if(++step===period){ou=u;ov=v;step=0;period<<=1;}
    }
    return -1;
  }
  function evalDendrite(px,py,max){
    let u=px,v=py,u2=u*u,v2=v*v;
    if(u2+v2>=256)return 1-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    const limMax=max-1;
    for(let n=0;n<limMax;n++){
      v=2*u*v+0.156;u=u2-v2-0.8;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    }
    return -1;
  }
  function evalShip(px,py,max){
    if(px*px+py*py<=0.0625)return -1;
    let u=0,v=0,u2=0,v2=0,n=0;
    const limMax=max-1,lim=limMax<32?limMax:32;
    for(;n<lim;n++){
      let next=2*u*v;if(next<0)next=-next;
      u=u2-v2+px;v=next+py;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    }
    let ou=u,ov=v,period=16,step=0;
    for(;n<limMax;n++){
      let next=2*u*v;if(next<0)next=-next;
      u=u2-v2+px;v=next+py;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
      if(Math.abs(u-ou)<1e-12&&Math.abs(v-ov)<1e-12)return -1;
      if(++step===period){ou=u;ov=v;step=0;period<<=1;}
    }
    return -1;
  }
  function evalTricorn(px,py,max){
    if(px*px+py*py<=0.0625)return -1;
    let u=0,v=0,u2=0,v2=0,n=0;
    const limMax=max-1,lim=limMax<32?limMax:32;
    for(;n<lim;n++){
      v=-2*u*v+py;u=u2-v2+px;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
    }
    let ou=u,ov=v,period=16,step=0;
    for(;n<limMax;n++){
      v=-2*u*v+py;u=u2-v2+px;u2=u*u;v2=v*v;
      if(u2+v2>=256)return n+2-Math.log(0.5*Math.log(u2+v2))*Math.LOG2E;
      if(Math.abs(u-ou)<1e-12&&Math.abs(v-ov)<1e-12)return -1;
      if(++step===period){ou=u;ov=v;step=0;period<<=1;}
    }
    return -1;
  }

  function evalByKind(kind,px,py,max){
    if(kind===0)return evalMandel(px,py,max);
    if(kind===1)return evalDendrite(px,py,max);
    if(kind===2)return evalJulia(px,py,max,-0.4,0.6);
    if(kind===3)return evalShip(px,py,max);
    return evalTricorn(px,py,max);
  }

  function buildColorTable(max,cScale,lutR,lutG,lutB){
    const cLen=(Math.max(1,max)+2)*cScale+2,invS=1/cScale;
    const cR=new Float32Array(cLen),cG=new Float32Array(cLen),cB=new Float32Array(cLen);
    for(let i=0;i<cLen;i++){
      const count=i*invS;
      const angle=2.82*Math.sqrt(count>0.01?count:0.01)-0.18;
      const h0=0.5+0.5*Math.cos(count*3.14),h2=h0*h0,h4=h2*h2,h8=h4*h4;
      let value=0.4+0.34*Math.cos(angle)+0.17*Math.cos(angle*2.8)+0.085*Math.cos(count*6.283)+0.23*h8*h4*h2;
      if(value<0)value=0;else if(value>1)value=1;
      const ci=(value*1023+0.5)|0,level=1-Math.exp(-count*0.135);
      cR[i]=lutR[ci]*level;cG[i]=lutG[ci]*level;cB[i]=lutB[ci]*level;
    }
    return {cR,cG,cB,maxIdx:cLen-2};
  }

  function shadeCounts(pxs,counts,w,h,cScale,tbl,wave=0){
    const {cR,cG,cB,maxIdx}=tbl;
    let s=14739^0x9e3779b9;
    for(let i=0,n=w*h;i<n;i++){
      s^=s<<13;s^=s>>>17;s^=s<<5;
      const base=7+((s&1023)*0.009765625-5)+wave,count=counts[i],k=i<<2;
      if(count<0){
        pxs[k]=base;pxs[k+1]=base+3;pxs[k+2]=base+10;pxs[k+3]=255;
      }else{
        const pos=count>0?count*cScale:0;
        const ci=pos<maxIdx?(pos|0):maxIdx,fr=pos<maxIdx?(pos-ci):0;
        pxs[k]=base+cR[ci]+(cR[ci+1]-cR[ci])*fr;
        pxs[k+1]=base+3+cG[ci]+(cG[ci+1]-cG[ci])*fr;
        pxs[k+2]=base+10+cB[ci]+(cB[ci+1]-cB[ci])*fr;
        pxs[k+3]=255;
      }
    }
  }

  function renderEscapePreview(pxs,w,h,cx,cy,unit,max,kind,cScale,tbl){
    const hw=w*0.5,hh=h*0.5;
    const counts=new Float32Array(w*h);
    counts.fill(NaN);
    for(let y0=0;y0<h;y0+=4){
      const y1=y0+4<h?y0+4:h-1,yEnd=y0+4<h?y0+4:h;
      const invDy4=y1>y0?1/(y1-y0):0;
      for(let x0=0;x0<w;x0+=4){
        const x1=x0+4<w?x0+4:w-1,xEnd=x0+4<w?x0+4:w;
        const i00=y0*w+x0,i10=y0*w+x1,i01=y1*w+x0,i11=y1*w+x1;
        let c00=counts[i00];if(c00!==c00){c00=evalByKind(kind,cx+(x0-hw)*unit,cy+(y0-hh)*unit,max);counts[i00]=c00;}
        let c10=counts[i10];if(c10!==c10){c10=evalByKind(kind,cx+(x1-hw)*unit,cy+(y0-hh)*unit,max);counts[i10]=c10;}
        let c01=counts[i01];if(c01!==c01){c01=evalByKind(kind,cx+(x0-hw)*unit,cy+(y1-hh)*unit,max);counts[i01]=c01;}
        let c11=counts[i11];if(c11!==c11){c11=evalByKind(kind,cx+(x1-hw)*unit,cy+(y1-hh)*unit,max);counts[i11]=c11;}
        if(c00<0&&c10<0&&c01<0&&c11<0){
          const xm=(x0+x1)>>1,ym=(y0+y1)>>1,im=ym*w+xm;
          let cm=counts[im];if(cm!==cm){cm=evalByKind(kind,cx+(xm-hw)*unit,cy+(ym-hh)*unit,max);counts[im]=cm;}
          if(cm<0){
            for(let y=y0;y<yEnd;y++){const row=y*w;for(let x=x0;x<xEnd;x++)counts[row+x]=-1;}
            continue;
          }
        }else if(c00>=0&&c10>=0&&c01>=0&&c11>=0){
          const mn=Math.min(c00,c10,c01,c11),mx=Math.max(c00,c10,c01,c11);
          const tol4=mn*0.025>2.0?mn*0.025:2.0;
          if(mx-mn<tol4){
            const xm=(x0+x1)>>1,ym=(y0+y1)>>1,im=ym*w+xm;
            let cm=counts[im];if(cm!==cm){cm=evalByKind(kind,cx+(xm-hw)*unit,cy+(ym-hh)*unit,max);counts[im]=cm;}
            if(cm>=0&&Math.abs(cm-0.25*(c00+c10+c01+c11))<0.1){
              const invDx4=x1>x0?1/(x1-x0):0;
              for(let y=y0;y<yEnd;y++){
                const ty=(y-y0)*invDy4,top=c00+(c01-c00)*ty,bot=c10+(c11-c10)*ty,row=y*w;
                for(let x=x0;x<xEnd;x++){
                  const idx=row+x;
                  if(counts[idx]!==counts[idx])counts[idx]=top+(bot-top)*((x-x0)*invDx4);
                }
              }
              continue;
            }
          }
        }
        for(let sy=y0;sy<yEnd;sy+=2){
          const sy1=sy+2<h?sy+2:h-1,syEnd=sy+2<yEnd?sy+2:yEnd;
          const invDy2=sy1>sy?1/(sy1-sy):0;
          for(let sx=x0;sx<xEnd;sx+=2){
            const sx1=sx+2<w?sx+2:w-1,sxEnd=sx+2<xEnd?sx+2:xEnd;
            const j0=sy*w+sx,j1=sy*w+sx1,j2=sy1*w+sx,j3=sy1*w+sx1;
            let a0=counts[j0];if(a0!==a0){a0=evalByKind(kind,cx+(sx-hw)*unit,cy+(sy-hh)*unit,max);counts[j0]=a0;}
            let a1=counts[j1];if(a1!==a1){a1=evalByKind(kind,cx+(sx1-hw)*unit,cy+(sy-hh)*unit,max);counts[j1]=a1;}
            let a2=counts[j2];if(a2!==a2){a2=evalByKind(kind,cx+(sx-hw)*unit,cy+(sy1-hh)*unit,max);counts[j2]=a2;}
            let a3=counts[j3];if(a3!==a3){a3=evalByKind(kind,cx+(sx1-hw)*unit,cy+(sy1-hh)*unit,max);counts[j3]=a3;}
            if(a0<0&&a1<0&&a2<0&&a3<0){
              for(let y=sy;y<syEnd;y++){const row=y*w;for(let x=sx;x<sxEnd;x++)counts[row+x]=-1;}
            }else if(a0>=0&&a1>=0&&a2>=0&&a3>=0){
              const mn=Math.min(a0,a1,a2,a3),mx=Math.max(a0,a1,a2,a3);
              const tol2=mn*0.03>1.1?mn*0.03:1.1;
              if(mx-mn<tol2){
                const invDx2=sx1>sx?1/(sx1-sx):0;
                for(let y=sy;y<syEnd;y++){
                  const ty=(y-sy)*invDy2,top=a0+(a2-a0)*ty,bot=a1+(a3-a1)*ty,row=y*w;
                  for(let x=sx;x<sxEnd;x++){
                    const idx=row+x;
                    if(counts[idx]!==counts[idx])counts[idx]=top+(bot-top)*((x-sx)*invDx2);
                  }
                }
              }else{
                for(let y=sy;y<syEnd;y++){
                  const py=cy+(y-hh)*unit,row=y*w;
                  for(let x=sx;x<sxEnd;x++){
                    const idx=row+x;
                    if(counts[idx]!==counts[idx])counts[idx]=evalByKind(kind,cx+(x-hw)*unit,py,max);
                  }
                }
              }
            }else{
              for(let y=sy;y<syEnd;y++){
                const py=cy+(y-hh)*unit,row=y*w;
                for(let x=sx;x<sxEnd;x++){
                  const idx=row+x;
                  if(counts[idx]!==counts[idx])counts[idx]=evalByKind(kind,cx+(x-hw)*unit,py,max);
                }
              }
            }
          }
        }
      }
    }
    shadeCounts(pxs,counts,w,h,cScale,tbl);
  }

  function renderEscapeFull(pxs,w,h,cx,cy,unit,max,kind,cScale,tbl){
    const hw=w*0.5,hh=h*0.5;
    const {cR,cG,cB,maxIdx}=tbl;
    let s=14739^0x9e3779b9;
    const sinStep=unit<0.015?4:1,invStep=1/sinStep;
    for(let y=0;y<h;y++){
      const py=cy+(y-hh)*unit,py8=py*8;
      let k=y*w*4,px0=cx-hw*unit,w0=3*Math.sin(px0*7+Math.sin(py8+px0));
      for(let x=0;x<w;){
        const nx=sinStep===1?x+1:(x+sinStep<w?x+sinStep:w);
        let wave=w0,dw=0;
        if(sinStep>1){
          const px1=cx+(nx-hw)*unit,w1=3*Math.sin(px1*7+Math.sin(py8+px1));
          dw=(w1-w0)*(nx-x===sinStep?invStep:1/(nx-x));
          w0=w1;
        }else{
          const pxc=cx+(x-hw)*unit;
          wave=3*Math.sin(pxc*7+Math.sin(py8+pxc));
        }
        for(;x<nx;x++,k+=4,wave+=dw){
          const count=evalByKind(kind,cx+(x-hw)*unit,py,max);
          s^=s<<13;s^=s>>>17;s^=s<<5;
          const base=7+((s&1023)*0.009765625-5)+wave;
          if(count<0){
            pxs[k]=base;pxs[k+1]=base+3;pxs[k+2]=base+10;pxs[k+3]=255;
          }else{
            const pos=count>0?count*cScale:0;
            const ci=pos<maxIdx?(pos|0):maxIdx,fr=pos<maxIdx?(pos-ci):0;
            pxs[k]=base+cR[ci]+(cR[ci+1]-cR[ci])*fr;
            pxs[k+1]=base+3+cG[ci]+(cG[ci+1]-cG[ci])*fr;
            pxs[k+2]=base+10+cB[ci]+(cB[ci+1]-cB[ci])*fr;
            pxs[k+3]=255;
          }
        }
      }
    }
  }

  const kind=id==='mandelbrot'?0:id==='dendrite'?1:id==='julia'?2:id==='burning-ship'?3:4;
  const max=100+Math.round(Math.log2(zoom)*18);
  const cScale=preview?16:32;
  let tbl;
  if(mem.tblId===id&&mem.tblMax===max&&mem.tblScale===cScale){
    tbl=mem.tbl;
  }else{
    tbl=buildColorTable(max,cScale,lutR,lutG,lutB);
    mem.tblId=id;mem.tblMax=max;mem.tblScale=cScale;mem.tbl=tbl;
  }
  if(fx!==undefined){
    const evaluate=deepEvaluator(kind,fx,fy,max-1,Math.hypot(w,h)*unit/2);
    const counts=new Float32Array(w*h);
    for(let y=0;y<h;y++){
      const dy=(y-h/2)*unit;
      for(let x=0;x<w;x++)counts[y*w+x]=evaluate((x-w/2)*unit,dy);
    }
    // At these spans the decorative wave is constant across the frame.
    shadeCounts(pixels,counts,w,h,cScale,tbl,preview?0:3*Math.sin(cx*7+Math.sin(cy*8+cx)));
  }
  else if(preview&&w>=8&&h>=8)renderEscapePreview(pixels,w,h,cx,cy,unit,max,kind,cScale,tbl);
  else renderEscapeFull(pixels,w,h,cx,cy,unit,max,kind,cScale,tbl);
  return pixels;
}
renderField.initWasm=astralWasm;
// Recover the current frame if a device cannot grow WASM memory or a kernel traps.
function renderJob(job){
  if(job.bands)return renderField(job);
  try{return renderField(job)}
  catch(error){
    if(!renderField._w)throw error;
    renderField._w=null;
    return renderField(job);
  }
}

