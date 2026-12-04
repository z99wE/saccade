// Vanilla JS WebGL2 port of Grainient (React Bits) for Saccade
(function () {
  const MAX_COLORS = 8;
  const DEFAULT_COLORS = ['#fdfcfa', '#f3ebd8', '#cdd3f2', '#d64570', '#221c33'];

  const VERTEX = `#version 300 es
  out vec2 vUv;
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vUv = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const FIELD = `#version 300 es
  precision highp float;
  uniform float uAspect;
  uniform float uTime;
  uniform vec3 uRamp[8];
  uniform int uCount;
  uniform vec2 uDir;
  uniform float uExtent;
  uniform float uFlow;
  uniform float uSilk;
  in vec2 vUv;
  out vec4 outColor;

  vec2 hash2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy) * 2.0 - 1.0;
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return 0.5 + 0.5 * mix(
      mix(dot(hash2(i), f), dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
      mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  vec2 drift(vec2 p, float t) {
    vec2 w1 = vec2(noise(p * 0.85 + vec2(t * 0.11, t * 0.07)), noise(p * 0.85 + vec2(4.1, 1.7) - vec2(t * 0.08, t * 0.12)));
    vec2 w2 = vec2(noise(p * 1.55 + w1 * 1.8 + vec2(1.3, 7.1) + t * 0.05), noise(p * 1.55 + w1 * 1.8 + vec2(6.4, 2.2) - t * 0.06));
    return (w1 - 0.5) * 1.1 + (w2 - 0.5) * 0.55;
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 w = p + drift(p + vec2(-uDir.y, uDir.x) * uTime * 0.45, uTime) * uFlow;
    float s = clamp(dot(w, uDir) / uExtent + 0.5, 0.0, 1.0);
    float scaled = s * float(uCount - 1);
    int idx = int(min(floor(scaled), float(uCount - 2)));
    float f = smoothstep(0.0, 1.0, scaled - float(idx));
    vec3 col = mix(uRamp[idx], uRamp[idx + 1], f);
    float sheen = sin(s * 3.14159265) * uSilk * 0.15;
    outColor = vec4(clamp(col + sheen, 0.0, 1.0), 1.0);
  }`;

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
  }

  window.mountGrainient = function mountGrainient(container, opts = {}) {
    if (!container) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'grainient-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    container.classList.add('grainient-container');
    container.prepend(canvas);

    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) return;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FIELD);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    const palette = (opts.colors || DEFAULT_COLORS).slice(0, MAX_COLORS);
    const probe = document.createElement('canvas').getContext('2d');
    const ramp = new Float32Array(MAX_COLORS * 3);
    palette.forEach((c, i) => {
      probe.fillStyle = c;
      probe.fillRect(0, 0, 1, 1);
      const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
      ramp.set([r / 255, g / 255, b / 255], i * 3);
    });

    const vao = gl.createVertexArray();
    const uAspect = gl.getUniformLocation(prog, 'uAspect');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uRamp = gl.getUniformLocation(prog, 'uRamp');
    const uCount = gl.getUniformLocation(prog, 'uCount');
    const uDir = gl.getUniformLocation(prog, 'uDir');
    const uExtent = gl.getUniformLocation(prog, 'uExtent');
    const uFlow = gl.getUniformLocation(prog, 'uFlow');
    const uSilk = gl.getUniformLocation(prog, 'uSilk');

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let time = 0, last = 0;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(container.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(container.clientHeight * dpr));
    }
    new ResizeObserver(resize).observe(container);
    resize();

    function frame(now) {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      if (!reduce) time += dt * (opts.speed ?? 0.6) * 0.2;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const aspect = w / h;
      const rad = ((opts.angle ?? 55) * Math.PI) / 180;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.uniform1f(uAspect, aspect);
      gl.uniform1f(uTime, time);
      gl.uniform3fv(uRamp, ramp);
      gl.uniform1i(uCount, palette.length);
      gl.uniform2f(uDir, Math.sin(rad), Math.cos(rad));
      gl.uniform1f(uExtent, aspect * Math.abs(Math.sin(rad)) + Math.abs(Math.cos(rad)));
      gl.uniform1f(uFlow, opts.flow ?? 0.8);
      gl.uniform1f(uSilk, opts.silk ?? 0.35);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduce) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };
})();
