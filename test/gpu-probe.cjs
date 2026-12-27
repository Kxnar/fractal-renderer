'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..');
function launchArgs() {
  if (process.env.CHROME && !process.env.CI) {
    return [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--enable-features=Vulkan',
      '--use-angle=vulkan',
      '--enable-gpu',
    ];
  }
  return [];
}

function buildPatchedGPUProbeSource(source = fs.readFileSync(path.join(ROOT, 'engine-gpu.js'), 'utf8')) {
  function patch(from, to) {
    assert.ok(source.includes(from), `engine-gpu.js shader changed, cannot find: ${from}`);
    source = source.replaceAll(from, to);
  }
  patch('SLOTS=17', 'SLOTS=17+128');
  patch('const data=new Float32Array(4*SLOTS)', 'const data=window.probeData=new Float32Array(4*SLOTS)');
  patch(
    'fn place(pixel:vec2f)->vec2f{return (pixel-u[0].xy*0.5)*u[1].x+u[1].yz;}',
    `fn place(pixel:vec2f)->vec2f{
      var k:i32=i32(pixel.x)+i32(pixel.y)*16;
      var o:vec2f=u[17+(k>>1u)].xy;
      if((k&1)==1){o=u[17+(k>>1u)].zw;}
      return o*u[1].x+u[1].yz;
    }`
  );
  patch(
    'if(c.x< -8.0){return paint(pixel,0.0,0.0,vec3f(0.0));}',
    `var v:f32=0.0;
      if(c.x> -8.0){v=floor((c.x+4.0+c.y)*256.0+0.5);}
      var hi:f32=floor(v/65536.0);var mid:f32=floor((v-hi*65536.0)/256.0);
      if(u[0].x>0.0){return vec3f(hi,mid,v-hi*65536.0-mid*256.0)/255.0;}`
  );
  patch('const cost=k=>known?steps*k*k/known:k>.5?Infinity:0;', 'const cost=k=>0;');
  return source;
}

module.exports = { launchArgs, buildPatchedGPUProbeSource };
