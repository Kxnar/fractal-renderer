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

// Render a single field. This function also runs in a self-contained worker so
// that opening the site directly from disk needs neither CORS nor a server.
function renderField({id,w,h,span,cx,cy,zoom,preview=false}) {
  const pixels=new Uint8ClampedArray(w*h*4);
  if(w<=0||h<=0)return pixels;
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
    fillBg(pixels,w,h,cx,cy,unit,preview);
    const hits=new Float32Array(w*h);
    if(id==='tree')renderTree(hits,w,h,cx,cy,unit,invUnit,preview);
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

  function shadeCounts(pxs,counts,w,h,cScale,tbl){
    const {cR,cG,cB,maxIdx}=tbl;
    let s=14739^0x9e3779b9;
    for(let i=0,n=w*h;i<n;i++){
      s^=s<<13;s^=s>>>17;s^=s<<5;
      const base=7+((s&1023)*0.009765625-5),count=counts[i],k=i<<2;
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
  if(preview&&w>=8&&h>=8)renderEscapePreview(pixels,w,h,cx,cy,unit,max,kind,cScale,tbl);
  else renderEscapeFull(pixels,w,h,cx,cy,unit,max,kind,cScale,tbl);
  return pixels;
}
