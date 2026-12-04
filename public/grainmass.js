// Vanilla JS WebGL GrainMass (Rose Dune silk particle ribbon)
(function () {
  const stage = document.getElementById('grain-mass-stage');
  if (!stage || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:0;display:block;';
  stage.prepend(canvas);

  const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return;

  const VS = `
    precision highp float;
    attribute vec2 aGridUv;
    attribute vec3 aRandom;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uDpr;
    uniform vec2 uMouse;
    uniform float uMouseEnergy;
    varying vec3 vColor;
    varying float vAlpha;

    vec4 permute(vec4 x){return mod(((x*34.0)+1.0)*x,289.0);}
    vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
    float snoise(vec3 v){
      const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
      vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
      vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
      vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
      i=mod(i,289.0);
      vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
      float n_=1.0/7.0;vec3 ns=n_*D.wyz-D.xzx;
      vec4 j=p-49.0*floor(p*ns.z*ns.z);
      vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
      vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);
      vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
      vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
      vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
      vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
      vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
      p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
      vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
      return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
    }
    vec3 evalSurface(vec2 uv,float t){
      float x=uv.x*1.48, y=uv.y*0.56;
      float n1=snoise(vec3(x*0.85+t*0.14,y*1.35-t*0.08,t*0.10));
      float n2=snoise(vec3(x*1.65-t*0.11,y*2.1+t*0.09,t*0.16+4.3));
      float fold1=sin(x*2.1+y*2.4+n1*1.65+t*0.25);
      float fold2=cos(x*3.3-y*1.9+n2*1.25-t*0.18);
      float ridge=sin(y*4.2+n1*2.1+x*0.9);
      return vec3(x+n2*0.09+fold2*0.05, y+fold1*0.20+fold2*0.10+n1*0.18-x*0.055, ridge*0.24+fold1*0.16+n1*0.28);
    }
    void main(){
      float t=uTime; float aspect=uResolution.x/max(uResolution.y,1.0);
      vec2 jUv=aGridUv+(aRandom.xy-0.5)*vec2(0.0085,0.012);
      vec3 pos=evalSurface(jUv,t);
      vec3 posU=evalSurface(jUv+vec2(0.015,0.0),t);
      vec3 posV=evalSurface(jUv+vec2(0.0,0.015),t);
      vec3 normal=normalize(cross(posU-pos,posV-pos));
      pos+=normal*(aRandom.z-0.5)*0.032;
      float persp=2.15/(2.15-pos.z*0.65);
      vec2 ndc=vec2(pos.x*persp/max(aspect*0.56,0.65),pos.y*persp);

      vec2 toP=ndc-uMouse; vec2 aD=vec2(toP.x*aspect,toP.y);
      float dist=length(aD);
      float interact=0.0;
      if(uMouseEnergy>0.002 && dist<0.32){
        float f=smoothstep(0.32,0.0,dist);
        vec2 dir=dist>0.0001?normalize(aD):vec2(1.0,0.0);
        ndc+=vec2(dir.x/aspect,dir.y)*f*f*uMouseEnergy*0.24;
        interact=f*uMouseEnergy;
      }

      float diff=clamp(dot(normal,normalize(vec3(-0.35,0.65,0.72)))*0.5+0.5,0.0,1.0);
      float crest=clamp(diff*0.62+smoothstep(-0.32,0.36,pos.z)*0.55,0.0,1.0);
      vec3 cShadow=vec3(0.424,0.427,0.439);
      vec3 cMid=vec3(0.722,0.643,0.580);
      vec3 cHigh=vec3(0.922,0.835,0.745);
      vec3 cAcc1=vec3(0.918,0.588,0.525);
      vec3 cAcc2=vec3(0.851,0.494,0.475);
      float b1=snoise(vec3(pos.x*0.95-t*0.08,pos.y*1.4,2.5));
      float b2=snoise(vec3(pos.x*1.35+t*0.06,pos.y*1.8-1.2,7.1));
      vec3 col=mix(cShadow,cMid,smoothstep(0.12,0.58,crest));
      col=mix(col,cHigh,smoothstep(0.50,0.94,crest));
      col=mix(col,cAcc1,smoothstep(-0.12,0.55,b1)*smoothstep(0.18,0.85,crest)*0.58);
      col=mix(col,cAcc2,smoothstep(0.05,0.68,b2)*smoothstep(0.12,0.78,crest)*0.36);
      col=mix(col,cHigh*1.12,interact*0.35);
      vColor=clamp(col+(aRandom.z-0.5)*0.16,0.0,1.0);
      vAlpha=smoothstep(1.0,0.62,abs(aGridUv.y))*mix(0.42,0.94,crest)*(0.78+aRandom.y*0.22);
      gl_Position=vec4(ndc,clamp(-pos.z*0.25,-0.95,0.95),1.0);
      gl_PointSize=clamp(1.65*uDpr*(0.68+aRandom.x*0.68),1.0,6.0*uDpr);
    }`;
  const FS = `
    precision mediump float;
    varying vec3 vColor;
    varying float vAlpha;
    void main(){
      vec2 cxy=2.0*gl_PointCoord-1.0;
      float r2=dot(cxy,cxy);
      if(r2>1.0) discard;
      gl_FragColor=vec4(vColor,vAlpha*smoothstep(1.0,0.18,r2));
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  const vs = compile(gl.VERTEX_SHADER, VS), fs = compile(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);

  const COUNT = 48000, cols = 300, rows = 160;
  const uvs = new Float32Array(COUNT * 2), rands = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    uvs[i * 2] = ((i % cols) / (cols - 1)) * 2 - 1;
    uvs[i * 2 + 1] = (Math.floor(i / cols) / (rows - 1)) * 2 - 1;
    rands[i * 3] = Math.random(); rands[i * 3 + 1] = Math.random(); rands[i * 3 + 2] = Math.random();
  }
  const b1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
  const a1 = gl.getAttribLocation(prog, 'aGridUv'); gl.enableVertexAttribArray(a1); gl.vertexAttribPointer(a1, 2, gl.FLOAT, false, 0, 0);
  const b2 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, rands, gl.STATIC_DRAW);
  const a2 = gl.getAttribLocation(prog, 'aRandom'); gl.enableVertexAttribArray(a2); gl.vertexAttribPointer(a2, 3, gl.FLOAT, false, 0, 0);

  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
  const uTime = gl.getUniformLocation(prog, 'uTime');
  const uRes = gl.getUniformLocation(prog, 'uResolution');
  const uDpr = gl.getUniformLocation(prog, 'uDpr');
  const uMouse = gl.getUniformLocation(prog, 'uMouse');
  const uME = gl.getUniformLocation(prog, 'uMouseEnergy');

  let dpr = 1, mx = 0, my = 0, me = 0, active = false, sim = 12, last = performance.now();
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(stage.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(stage.clientHeight * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  new ResizeObserver(resize).observe(stage);
  resize();

  stage.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    mx = ((e.clientX - r.left) / r.width) * 2 - 1;
    my = -(((e.clientY - r.top) / r.height) * 2 - 1);
    active = true;
  });
  stage.addEventListener('pointerleave', () => { active = false; });

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; sim += dt * 0.35;
    me += ((active ? 1 : 0) - me) * Math.min(1, dt * 6);
    gl.clearColor(0.992, 0.988, 0.980, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uTime, sim);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uDpr, dpr);
    gl.uniform2f(uMouse, mx, my);
    gl.uniform1f(uME, me);
    gl.drawArrays(gl.POINTS, 0, COUNT);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
