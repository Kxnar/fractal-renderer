// Motion frames for the fern and the Sierpinski triangle.
//
// Settled frames scatter random samples, so a cheap version of one sparkles as
// the camera moves. This walks the same affine maps down to sub-pixel copies
// and deposits each copy's share of the samples with antialiasing. Children
// slide out of their parent as they grow, so detail never appears in one step.
//
// Workers embed this alongside renderField. Caches hold only values
// derived from their keys, so a job always produces the same bytes.
// Returns settled-style RGBA, or null when the caller should use renderJob.
function renderGeometryMotion(job){
  const {id,w,h,span,cx,cy,zoom,fx}=job;
  const fern=id==='fern';
  if(!fern&&id!=='sierpinski'||job.bands||job.points||job.probeOnly)return null;
  if(!(w>0&&h>0&&span>0&&zoom>0)||w!==(w|0)||h!==(h|0))return null;
  const deep=fx!==undefined;
  // Size of the settled frame whose brightness this one should match.
  const fullW=job.fullW||w,fullH=job.fullH||h;
  const unit=span/Math.min(w,h),n=w*h,hw=w/2,hh=h/2;
  const mem=renderGeometryMotion._c||(renderGeometryMotion._c={});
  const str=fern?.7:.3;

  // Each row holds two affine rows in hundredths, then a probability.
  const maps=fern?[[0,0,0,0,16,0,.01],[85,4,0,-4,85,160,.85],
    [20,-26,0,23,22,160,.07],[-15,28,0,26,24,44,.07]]:
    [[50,0,-68,0,50,56,1/3],[50,0,68,0,50,56,1/3],[50,0,0,0,50,-62,1/3]];
  let shape=mem[id];
  if(!shape){
    // Mean colour over the random hit counts a settled pixel would receive,
    // indexed by the exponent and top seven mantissa bits of the expectation.
    const stops=[[6,15,24],[16,52,64],[44,98,92],[203,145,70],[255,239,174]];
    const colour=hits=>{
      const glow=Math.min(1,Math.log1p(hits)*.34),p=((450+570*glow)|0)/256;
      const i=p|0,t=p-i;
      return stops[i].map((v,c)=>(v+(stops[i+1][c]-v)*t)*glow);
    };
    const counts=Array.from({length:160},(_,k)=>colour(k*str));
    const first=(127-16)*128,size=40*128,tone=new Float32Array(size*3);
    for(let i=0;i<size;i++){
      const e=first+i,mean=2**((e>>7)-127)*(1+((e&127)+.5)/128);
      let rgb=[0,0,0];
      if(mean>80)rgb=colour(mean*str);
      else for(let k=1,p=Math.exp(-mean);k<160;k++){
        p*=mean/k;
        for(let c=0;c<3;c++)rgb[c]+=p*counts[k][c];
      }
      tone.set(rgb,i*3);
    }
    // Put each copy's origin at its centre of mass, so replacing a copy by
    // its children leaves the average position unchanged.
    let mx=0,my=0;
    for(let i=0;i<4000;i++){
      let x=0,y=0;
      for(const [a,b,e,c,d,f,p] of maps){x+=p*(a*mx+b*my+e)/100;y+=p*(c*mx+d*my+f)/100;}
      mx=x;my=y;
    }
    const moves=maps.map(([a,b,e,c,d,f,p])=>[a/100,b/100,c/100,d/100,
      (a*mx+b*my+e)/100-mx,(c*mx+d*my+f)/100-my,p,
      // Share of the points: by area, so sparse leaves stay as even as dense ones.
      fern?Math.max(.02,Math.abs(a*d-b*c)/10000):p]);
    const box=fern?[-2.2,2.7,0,10]:[-1.36,1.36,-1.24,1.12];
    shape=mem[id]={tone,clusters:[],mx,my,moves:new Float64Array(moves.flat()),
      bx:(box[0]+box[1])/2-mx,by:(box[2]+box[3])/2-my,rx:(box[1]-box[0])/2,ry:(box[3]-box[2])/2};
  }
  const {tone,mx,my,moves,bx,by,rx,ry}=shape;

  // Expected samples per output pixel. The border absorbs edge splats.
  const W=w+2,cells=W*(h+2);
  if(!mem.density||mem.density.length!==cells){
    mem.density=new Float32Array(cells);
    mem.bits=new Uint32Array(mem.density.buffer);
  }
  const density=mem.density,bits=mem.bits;
  density.fill(0);

  // Roots: a,b,c,d and centre of mass in pixels, then expected samples.
  const roots=[];
  function addRoot(a,b,e,c,d,f,mass){
    roots.push([a,b,c,d,e+a*mx+b*my,f+c*mx+d*my,mass,
      fern?49*Math.abs(a*d-b*c):(2.72*Math.abs(a))**Math.log2(3)]);
  }
  if(!deep){
    const total=Math.min(8000000,fullW*fullH*5*zoom);
    if(fern)addRoot(.245/unit,0,(-.0392-cx)/unit+hw,0,-.245/unit,(1.225-cy)/unit+hh,total);
    else addRoot(1/unit,0,hw-cx/unit,0,1/unit,hh-cy/unit,total);
  }else{
    // Reuse the exact same fixed-point clipping and copy weights as WebGPU.
    const scale=Math.sqrt(fullW*fullH/n);
    const gain=Math.min(2400000,fullW*fullH*3)/Math.min(2400000,n*3);
    function geometryPlan(a,b,e,c,d,f,count,line){
      if(!line){addRoot(a,b,e,c,d,f,count*gain);return}
      // A stem has two 1.4-strength dots per settled pixel of length.
      const mass=Math.hypot(a,b)/count*4*scale;
      for(let i=0;i<count;i++)splat(e+a*(i+.5)/count,c+b*(i+.5)/count,mass);
    }
    renderField({...job,preview:false,geometryPlan});
  }

  function splat(x,y,mass){
    x+=.5;y+=.5;
    if(!(x>=0&&y>=0&&x<w+1&&y<h+1))return;
    const ix=x|0,iy=y|0,u=x-ix,v=(y-iy)*mass,t=mass-v,k=iy*W+ix;
    density[k]+=t-t*u;density[k+1]+=t*u;
    density[k+W]+=v-v*u;density[k+W+1]+=v*u;
  }

  const kids=moves.length/8,CLUSTER=700,STEPS=16;
  const stack=mem.stack||(mem.stack=new Float64Array(8*4096));
  // A copy worth `detail` points, as x,y,share triples in its own coordinates.
  // A child starts at its parent's position and slides out as detail doubles.
  function cluster(level){
    const saved=shape.clusters[level];
    if(saved)return saved;
    const detail=2**(level/STEPS),points=[];
    (function grow(a,b,c,d,e,f,g,q,share,size){
      if(size<=1){points.push(g,q,share);return;}
      const t=Math.min(1,size-1);
      // A fern stem holds 1% of its leaf. Leave it with the leaf until it
      // can be seen, then fade it in, instead of spending a point on each.
      const stem=fern?Math.max(0,Math.min(1,size/4-1)):1;
      for(let m=stem?0:8;m<moves.length;m+=8){
        const A=moves[m],B=moves[m+1],C=moves[m+2],D=moves[m+3],E=moves[m+4],F=moves[m+5];
        const ox=a*E+b*F,oy=c*E+d*F;
        grow(a*A+b*C,a*B+b*D,c*A+d*C,c*B+d*D,e+ox,f+oy,g+ox*t,q+oy*t,
          share*(!fern||m>8?moves[m+6]:m?.86-.01*stem:.01*stem),size*moves[m+7]);
      }
    })(1,0,0,1,0,0,0,0,1,detail);
    return shape.clusters[level]=new Float32Array(points);
  }
  // Share of a point that falls in the next pixel, by 1/256 pixel position.
  // The narrow footprint keeps thin stems thin without snapping to the grid.
  const cover=mem.cover||(mem.cover=Float32Array.from({length:256},(_,i)=>
    Math.max(0,Math.min(1,((i+.5)/256-.5)*1.4+.5))));
  function stamp(points,a,b,c,d,e,f,mass,inside){
    a*=256;b*=256;c*=256;d*=256;e=e*256+128;f=f*256+128;
    const right=(w+1)*256,bottom=(h+1)*256;
    for(let i=0,end=points.length;i<end;i+=3){
      const X=points[i],Y=points[i+1],x=a*X+b*Y+e,y=c*X+d*Y+f;
      if(!inside&&!(x>=0&&y>=0&&x<right&&y<bottom))continue;
      const ix=x|0,iy=y|0,m=points[i+2]*mass,u=cover[ix&255],v=cover[iy&255]*m,t=m-v;
      const k=(iy>>8)*W+(ix>>8),tu=t*u,vu=v*u;
      density[k]+=t-tu;density[k+1]+=tu;density[k+W]+=v-vu;density[k+W+1]+=vu;
    }
  }
  // Without a spacing, estimate how much of the shape is in view.
  // With one, stamp clusters that give each point about that many pixels.
  function walk(spacing){
    let seen=0;
    for(const root of roots){
      stack.set(root);
      let top=8;
      while(top){
        top-=8;
        const a=stack[top],b=stack[top+1],c=stack[top+2],d=stack[top+3];
        const e=stack[top+4],f=stack[top+5],mass=stack[top+6],area=stack[top+7];
        const ex=Math.abs(a)*rx+Math.abs(b)*ry+1,ey=Math.abs(c)*rx+Math.abs(d)*ry+1;
        const x=e+a*bx+b*by,y=f+c*bx+d*by;
        if(x+ex<0||x-ex>w||y+ey<0||y-ey>h)continue;
        if(!spacing){
          if(Math.max(ex,ey)<=coarse){
            const vx=(Math.min(w,x+ex)-Math.max(0,x-ex))/(2*ex);
            const vy=(Math.min(h,y+ey)-Math.max(0,y-ey))/(2*ey);
            seen+=area*vx*vy;
            continue;
          }
        }else{
          const detail=area/spacing;
          if(detail<=CLUSTER){
            const points=cluster(detail>1?Math.round(Math.log2(detail)*STEPS):0);
            stamp(points,a,b,c,d,e,f,mass,x-ex>=0&&x+ex<=w&&y-ey>=0&&y+ey<=h);
            continue;
          }
        }
        for(let j=0,m=0;j<kids;j++,m+=8,top+=8){
          const A=moves[m],B=moves[m+1],C=moves[m+2],D=moves[m+3],E=moves[m+4],F=moves[m+5];
          stack[top]=a*A+b*C;stack[top+1]=a*B+b*D;
          stack[top+2]=c*A+d*C;stack[top+3]=c*B+d*D;
          stack[top+4]=e+a*E+b*F;stack[top+5]=f+c*E+d*F;stack[top+6]=mass*moves[m+6];stack[top+7]=area*moves[m+7];
        }
      }
    }
    return seen;
  }
  const coarse=Math.max(3,Math.min(w,h)/24),seen=walk(0);
  if(seen>0)walk(Math.max(fern?1.2:.6,seen/Math.min(420000,n*.47)));

  // Fixed grain, matching a settled frame of the same pixel dimensions.
  if(!mem.grain||mem.grain.length!==n){
    const grain=mem.grain=new Float32Array(n);
    for(let i=0,s=14739^0x9e3779b9;i<n;i++){
      s^=s<<13;s^=s>>>17;s^=s<<5;
      grain[i]=2+(s&1023)*.009765625;
    }
  }
  const grain=mem.grain,out=new Uint8ClampedArray(n*4),rgba=new Uint32Array(out.buffer);
  const rescale=n/(fullW*fullH),first=(127-16)*128,last=40*128-1;
  if(rescale!==1)for(let i=0;i<cells;i++)density[i]*=rescale;
  // Interpolate the slow background wave between samples .45 radians apart.
  const step=Math.max(1,Math.min(64,.056/unit))|0;
  const cols=Math.ceil(w/step)+1,phase=new Float64Array(cols*3);
  for(let i=0;i<cols;i++){
    const p=cx+(Math.min(w,i*step)-hw)*unit;
    phase[i*3]=p*7;phase[i*3+1]=Math.cos(p);phase[i*3+2]=Math.sin(p);
  }
  for(let y=0,i=0;y<h;y++){
    const py=(cy+(y-hh)*unit)*8,sy=Math.sin(py),cy8=Math.cos(py);
    let r=(y+1)*W+1,left=3*Math.sin(phase[0]+sy*phase[1]+cy8*phase[2]);
    for(let x=0,q=3;x<w;q+=3){
      const end=Math.min(w,x+step),right=3*Math.sin(phase[q]+sy*phase[q+1]+cy8*phase[q+2]),slope=(right-left)/(end-x);
      for(let v=left;x<end;x++,i++,r++,v+=slope){
        const base=grain[i]+v+1.5;
        let t=(bits[r]>>>16)-first;
        if(t<0){
          const p=base>1?base-1|0:0;
          rgba[i]=0xff000000|((base+9|0)<<16)|((base+2|0)<<8)|p;
        }else{
          if(t>last)t=last;
          t*=3;
          const R=base-1+tone[t]|0,G=base+2+tone[t+1]|0,B=base+9+tone[t+2]|0;
          rgba[i]=0xff000000|((B>255?255:B)<<16)|((G>255?255:G)<<8)|(R>255?255:R<0?0:R);
        }
      }
      left=right;
    }
  }
  return out;
}
