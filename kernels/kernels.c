// WebAssembly SIMD128 compute kernels for engine.js
// Self-contained freestanding C (no libc/libm imports). Built via ./kernels/build.sh.

#include <stdint.h>
#include <wasm_simd128.h>

extern unsigned char __heap_base;

#define EXPORT __attribute__((visibility("default")))

EXPORT uint32_t get_heap_base(void) {
  return (uint32_t)(uintptr_t)&__heap_base;
}


#include "math.h"
#include "shading.h"
#include "fp512.h"
#include "bivariate.h"
#include "ship.h"
#include "perturbation.h"
#include "shallow.h"
#include "geometry.h"
