// WebGPU motion frames for the fern, triangle and branching tree. The CPU clips
// copies in camera-relative coordinates, so the shader only sees pixel units.
// Each group follows 64 independent walks of 32 points. Seeding by local
// index keeps the points attached to a copy as it moves across the screen.
function createGeometryGPU(device, ctx, format) {
  const code = `
    struct Copy { x: vec3f, end: f32, y: vec3f, samples: f32 }
    struct View { size: vec2u, count: u32, kind: u32, gain: f32, unit: f32, center: vec2f }
    @group(0) @binding(0) var<uniform> view: View;
    @group(0) @binding(1) var<storage,read> copies: array<Copy>;
    @group(0) @binding(2) var<storage,read_write> hits: array<atomic<u32>>;
    @group(0) @binding(3) var<storage,read> counts: array<u32>;

    fn hash(seed: u32) -> u32 {
      var x = seed * 747796405u + 2891336453u;
      x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
      return (x >> 22u) ^ x;
    }
    fn stepPoint(p: vec2f, r: f32) -> vec2f {
      if (view.kind == 0u) {
        return .5*p + select(vec2f(select(-.68,.68,r>=1./3.),.56),vec2f(0,-.62),r>=2./3.);
      }
      if (r < .01) { return vec2f(0,.16*p.y); }
      if (r < .86) { return .85*p + .04*vec2f(p.y,-p.x) + vec2f(0,1.6); }
      if (r < .93) { return vec2f(.20*p.x-.26*p.y,.23*p.x+.22*p.y+1.6); }
      return vec2f(-.15*p.x+.28*p.y,.26*p.x+.24*p.y+.44);
    }
    fn deposit(p: vec2f, weight: u32) {
      if (all(p >= vec2f(0)) && all(p < vec2f(view.size))) {
        atomicAdd(&hits[u32(p.y)*view.size.x + u32(p.x)],weight);
      }
    }
    @compute @workgroup_size(64)
    fn scatter(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
      var lo = 0u;
      var hi = view.count;
      if (view.kind == 3u) { lo = group.x; hi = lo; }
      while (lo < hi) {
        let mid = (lo+hi)/2u;
        if (group.x < u32(copies[mid].end)) { hi = mid; } else { lo = mid+1u; }
      }
      let leaf = copies[lo];
      var block = group.x;
      if (lo > 0u) { block -= u32(copies[lo-1u].end); }
      let first = select(block*2048u + lane,lane,view.kind==3u);
      let n = u32(abs(leaf.samples));
      if (first >= n) { return; }
      if (view.kind == 2u) {
        for (var i=first; i<min(n,first+2048u); i+=64u) {
          let jitter = (f32(hash(i+lo*65537u)&1023u)/1024.-.5)*leaf.y.y;
          deposit(leaf.x.xy+vec2f(leaf.x.z,leaf.y.x)*f32(i)+jitter,9u);
        }
        return;
      }
      if (leaf.samples < 0.) {
        let end = select(min(n,first+2048u),n,view.kind==3u);
        for (var i=first; i<end; i+=64u) {
          deposit(vec2f(leaf.x.z,leaf.y.x) + leaf.x.xy*(f32(i)/f32(n)),14u);
        }
        return;
      }
      var seed = hash(first+1u) | 1u;
      var p = vec2f(0);
      let burn = select(14u,44u,view.kind!=0u);
      let length = min(32u,(n-first+63u)/64u);
      for (var i=0u; i<burn+length; i++) {
        seed ^= seed << 13u; seed ^= seed >> 17u; seed ^= seed << 5u;
        p = stepPoint(p,f32(seed)*2.3283064365386963e-10);
        if (i>=burn) {
          let q = vec3f(p,1);
          deposit(vec2f(dot(q,leaf.x),dot(q,leaf.y)),select(3u,7u,view.kind!=0u));
        }
      }
    }
    @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0,1);
    }
    @fragment fn colour(@builtin(position) p: vec4f) -> @location(0) vec4f {
      let index = u32(p.y)*view.size.x + u32(p.x);
      let hitsPerPixel = .1*f32(counts[index]);
      let glow = min(1.,.34*log(1.+hitsPerPixel*select(view.gain,1.,view.kind>=2u)))
               * select(1.,view.gain,view.kind>=2u);
      let t = floor(450.+570.*glow)/256.;
      let palette = array<vec3f,4>(vec3f(16,52,64),vec3f(44,98,92),vec3f(203,145,70),vec3f(255,239,174));
      let pigment = mix(palette[u32(t)-1u],palette[u32(t)],fract(t));
      let grain = f32(hash(index)&1023u)*.009765625-5.;
      let world = view.center + (p.xy-.5-.5*vec2f(view.size))*view.unit;
      let wave = 3.*sin(world.x*7.+sin(world.y*8.+world.x));
      return vec4f((vec3f(7,10,17)+grain+wave+pigment*glow)/255.,1);
    }`;
  const module = device.createShaderModule({ code });
  let scatter, shade, uniform, transforms, hits, computeGroup, shadeGroup;
  let rows = new Float32Array(8192 * 8);
  const ready = Promise.all([
    device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'scatter'}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vertex'},
      fragment:{module,entryPoint:'colour',targets:[{format}]}}),
  ]).then(p => { [scatter, shade] = p; return true; }).catch(() => false); // CPU previews remain available.

  function release() {
    for (const buffer of [uniform, transforms, hits]) buffer?.destroy();
    uniform = transforms = hits = computeGroup = shadeGroup = null;
  }
  // Deep branches are defined in 448-bit space. Switch to camera-relative
  // pixels when double precision retains at least 20 fractional pixel bits.
  // Preserve the settled traversal order and visit cap in crowded crowns.
  const vectors = [];
  const cosine = Float64Array.from({length:360}, (_,i) => Math.cos(i*Math.PI/180));
  const sine = Float64Array.from({length:360}, (_,i) => Math.sin(i*Math.PI/180));
  function treePlan({fx,fy,span,w,h}, emit) {
    const Q=1n<<448n, S=2**448, fixed=x=>BigInt(x*S), abs=x=>x<0n?-x:x;
    const unit=span/Math.min(w,h), pixel=S*unit, hw=w/2, hh=h/2;
    const W=fixed(unit*hw), H=fixed(unit*hh), cutoff=span*.0025/unit;
    const local=fixed(unit*2**31);
    let visited=0;
    function nearby(x,y,len,angle,depth) {
      if(++visited>60000 || Math.abs(x)>hw+4*len || Math.abs(y)>hh+4*len)return;
      const degree=(angle%360+360)%360;
      const dx=len*sine[degree], dy=-len*cosine[degree];
      let lo=0,hi=1;
      if(dx){
        const a=(-hw-x)/dx,b=(hw-x)/dx;
        lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
      }else if(Math.abs(x)>hw)hi=0;
      if(dy){
        const a=(-hh-y)/dy,b=(hh-y)/dy;
        lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
      }else if(Math.abs(y)>hh)hi=0;
      if(lo<hi)emit(dx*(hi-lo),dy*(hi-lo),x+dx*lo+hw,y+dy*lo+hh,0,0,Math.ceil(len*(hi-lo)*2),true);
      if(len<cutoff)return;
      const spread=Math.max(30,52-depth*2);
      nearby(x+dx,y+dy,len*.685,angle+spread,depth+1);
      nearby(x+dx,y+dy,len*.685,angle-spread,depth+1);
    }
    function walk(x,y,len,angle,depth) {
      if(len<local)return nearby(Number(x)/pixel,Number(y)/pixel,Number(len)/pixel,angle,depth);
      if(++visited>60000||abs(x)>W+4n*len||abs(y)>H+4n*len)return;
      // Length depends only on depth. The same angle recurs across siblings.
      const level=vectors[depth] ||= new Map();
      let v=level.get(angle);
      if(!v){
        const r=angle*Math.PI/180;
        v=[len*fixed(Math.sin(r))/Q,-len*fixed(Math.cos(r))/Q,len*685n/1000n];
        level.set(angle,v);
      }
      const [dx,dy,next]=v;
      if(abs(x)<=W+abs(dx)&&abs(y)<=H+abs(dy)){
        let lo=0n,hi=Q;
        for(const [p,d,r] of [[x,dx,W],[y,dy,H]]){
          if(!d)continue;
          let a=(-r-p)*Q/d,b=(r-p)*Q/d;
          if(a>b)[a,b]=[b,a];
          if(a>lo)lo=a;if(b<hi)hi=b;
        }
        if(lo<hi){
          const u=Number(x+dx*lo/Q)/pixel+hw,v=Number(y+dy*lo/Q)/pixel+hh;
          const a=Number(dx*(hi-lo)/Q)/pixel,b=Number(dy*(hi-lo)/Q)/pixel;
          emit(a,b,u,v,0,0,Math.ceil(Math.hypot(a,b)*2),true);
        }
      }
      const spread=Math.max(30,52-depth*2);
      walk(x+dx,y+dy,next,angle+spread,depth+1);
      walk(x+dx,y+dy,next,angle-spread,depth+1);
    }
    walk(-fx,fixed(1.2)-fy,fixed(.86),0,0);
  }
  function draw(job) {
    if (!scatter) return false;
    const {w,h,id} = job;
    // Keep the expected hits per pixel when the GPU lowers resolution.
    // The full renderer caps the sample count, so a smaller preview with
    // the same cap would make the shape flash brighter during motion.
    const density = pixels => job.fx === undefined
      ? Math.min(8000000/pixels,5*job.zoom) : Math.min(2400000/pixels,3);
    const reduction = id === 'tree' || job.fx !== undefined ? 1 :
      Math.max(1,Math.min(8000000,w*h*5*job.zoom)/2100000);
    const ratio = density(job.fullPixels)/density(w*h)/reduction;
    const deepTree = id==='tree' && job.fx !== undefined;
    if(deepTree && rows.length<60000*8)rows=new Float32Array(60000*8);
    let groups = 0, count = 0;
    function emit(a,b,e,c,d,f,samples,line) {
      if (!line && id !== 'tree') samples = Math.round(samples*ratio);
      if (!samples || count >= rows.length/8) return;
      groups += deepTree ? 1 : Math.ceil(samples/2048);
      const i=count++*8;
      rows[i]=a;rows[i+1]=b;rows[i+2]=e;rows[i+3]=groups;
      rows[i+4]=c;rows[i+5]=d;rows[i+6]=f;rows[i+7]=line?-samples:samples;
    }
    emit.deadline = performance.now()+4;
    if (deepTree) treePlan(job,emit);
    else if (renderField({...job,preview:false,geometryPlan:emit}) === false ||
        count >= rows.length/8 || groups > 65535) return false;
    if (!hits || hits.size < w*h*4 || transforms.size < rows.byteLength) {
      release();
      uniform = device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      transforms = device.createBuffer({size:rows.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      hits = device.createBuffer({size:w*h*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      const entry = (binding,buffer) => ({binding,resource:{buffer}});
      computeGroup = device.createBindGroup({layout:scatter.getBindGroupLayout(0),
        entries:[entry(0,uniform),entry(1,transforms),entry(2,hits)]});
      shadeGroup = device.createBindGroup({layout:shade.getBindGroupLayout(0),
        entries:[entry(0,uniform),entry(3,hits)]});
    }
    const settings = new Uint32Array([w,h,count,deepTree?3:id==='tree'?2:id==='fern'?1:0,0,0,0,0]);
    const gain = id === 'tree' ? (w*h/job.fullPixels)**.4 : reduction;
    new Float32Array(settings.buffer).set([gain,job.span/Math.min(w,h),job.cx,job.cy],4);
    device.queue.writeBuffer(uniform,0,settings);
    const encoder = device.createCommandEncoder();
    encoder.clearBuffer(hits,0,w*h*4);
    if (groups) {
      device.queue.writeBuffer(transforms,0,rows,0,count*8);
      const pass = encoder.beginComputePass();
      pass.setPipeline(scatter);
      pass.setBindGroup(0,computeGroup);
      pass.dispatchWorkgroups(groups);
      pass.end();
    }
    const pass = encoder.beginRenderPass({colorAttachments:[{
      view:ctx.getCurrentTexture().createView(), loadOp:'clear', storeOp:'store',
    }]});
    pass.setPipeline(shade);
    pass.setBindGroup(0,shadeGroup);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return true;
  }
  return {draw,release,ready};
}
