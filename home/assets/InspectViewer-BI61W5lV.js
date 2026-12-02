import{r as e}from"./rolldown-runtime-XKyaHtl9.js";import{t}from"./react-DlmbjZJV.js";import{a as n,c as r,i,l as a,n as o,o as s,r as c,s as l}from"./useCaseTextures-_5Krf1Z5.js";import{A as u,B as d,C as f,P as p,T as m,at as h,ct as g,et as _,i as v,k as y,ut as b,v as x}from"./GltfCase-BpShTHca.js";import{E as S,St as C,ft as w}from"./CoverImage-o6YTQgJ_.js";import{o as T}from"./manuals-qh3eoeBm.js";import{Y as E,i as D}from"./App-BE_y64V4.js";import{t as O}from"./ContactShadows-DzaLCnQO.js";import{t as k}from"./jsx-runtime-LKYXHABd.js";import{t as A}from"./FrameCap-48uBrbV5.js";import{c as j,l as M}from"./Icon-mDLrLJ74.js";import{n as N}from"./springs-C1Iz4a5Y.js";import{a as P,c as F,n as I,s as L,t as R}from"./handoff-BGkI0U0u.js";import{i as z,n as B}from"./index-7N7AyGs6.js";var V=e(t()),H=({focus:e=0,size:t=25,samples:n=10},r)=>{let i=r?`unpackRGBAToDepth( texture2D( shadowMap, uv + offset ) )`:`texture2D( shadowMap, uv + offset ).r`;return`
#define PENUMBRA_FILTER_SIZE float(${t})
#define RGB_NOISE_FUNCTION(uv) (randRGB(uv))
vec3 randRGB(vec2 uv) {
  return vec3(
    fract(sin(dot(uv, vec2(12.75613, 38.12123))) * 13234.76575),
    fract(sin(dot(uv, vec2(19.45531, 58.46547))) * 43678.23431),
    fract(sin(dot(uv, vec2(23.67817, 78.23121))) * 93567.23423)
  );
}

vec3 lowPassRandRGB(vec2 uv) {
  // 3x3 convolution (average)
  // can be implemented as separable with an extra buffer for a total of 6 samples instead of 9
  vec3 result = vec3(0);
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(-1.0, +1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2( 0.0, +1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0, -1.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0,  0.0));
  result += RGB_NOISE_FUNCTION(uv + vec2(+1.0, +1.0));
  result *= 0.111111111; // 1.0 / 9.0
  return result;
}
vec3 highPassRandRGB(vec2 uv) {
  // by subtracting the low-pass signal from the original signal, we're being left with the high-pass signal
  // hp(x) = x - lp(x)
  return RGB_NOISE_FUNCTION(uv) - lowPassRandRGB(uv) + 0.5;
}


vec2 pcssVogelDiskSample(int sampleIndex, int sampleCount, float angle) {
  const float goldenAngle = 2.399963f; // radians
  float r = sqrt(float(sampleIndex) + 0.5f) / sqrt(float(sampleCount));
  float theta = float(sampleIndex) * goldenAngle + angle;
  float sine = sin(theta);
  float cosine = cos(theta);
  return vec2(cosine, sine) * r;
}
float penumbraSize( const in float zReceiver, const in float zBlocker ) { // Parallel plane estimation
  return (zReceiver - zBlocker) / zBlocker;
}
float findBlocker(sampler2D shadowMap, vec2 uv, float compare, float angle) {
  float texelSize = 1.0 / float(textureSize(shadowMap, 0).x);
  float blockerDepthSum = float(${e});
  float blockers = 0.0;

  int j = 0;
  vec2 offset = vec2(0.);
  float depth = 0.;

  #pragma unroll_loop_start
  for(int i = 0; i < ${n}; i ++) {
    offset = (pcssVogelDiskSample(j, ${n}, angle) * texelSize) * 2.0 * PENUMBRA_FILTER_SIZE;
    depth = ${i};
    if (depth < compare) {
      blockerDepthSum += depth;
      blockers++;
    }
    j++;
  }
  #pragma unroll_loop_end

  if (blockers > 0.0) {
    return blockerDepthSum / blockers;
  }
  return -1.0;
}

        
float vogelFilter(sampler2D shadowMap, vec2 uv, float zReceiver, float filterRadius, float angle) {
  float texelSize = 1.0 / float(textureSize(shadowMap, 0).x);
  float shadow = 0.0f;
  int j = 0;
  vec2 vogelSample = vec2(0.0);
  vec2 offset = vec2(0.0);
  #pragma unroll_loop_start
  for (int i = 0; i < ${n}; i++) {
    vogelSample = pcssVogelDiskSample(j, ${n}, angle) * texelSize;
    offset = vogelSample * (1.0 + filterRadius * float(${t}));
    shadow += step( zReceiver, ${i} );
    j++;
  }
  #pragma unroll_loop_end
  return shadow * 1.0 / ${n}.0;
}

float PCSS (sampler2D shadowMap, vec4 coords) {
  vec2 uv = coords.xy;
  float zReceiver = coords.z; // Assumed to be eye-space z in this code
  float angle = highPassRandRGB(gl_FragCoord.xy).r * PI2;
  float avgBlockerDepth = findBlocker(shadowMap, uv, zReceiver, angle);
  if (avgBlockerDepth == -1.0) {
    return 1.0;
  }
  float penumbraRatio = penumbraSize(zReceiver, avgBlockerDepth);
  return vogelFilter(shadowMap, uv, zReceiver, 1.25 * penumbraRatio, angle);
}`};function U(e,t,n){t.traverse(t=>{t.material&&(Array.isArray(t.material)?t.material:[t.material]).forEach(t=>{e.properties.remove(t),t.dispose==null||t.dispose(),t.needsUpdate=!0})}),e.info.programs.length=0,e.compile(t,n)}function W({focus:e=0,samples:t=10,size:n=25}){let r=f(e=>e.gl),i=f(e=>e.scene),a=f(e=>e.camera);return V.useEffect(()=>{let o=m.shadowmap_pars_fragment,s=!o.includes(`sampler2DShadow`),c=o.lastIndexOf(`float getShadow( sampler2D shadowMap`),l=o.indexOf(`if ( frustumTest ) {`,c)+20;if(c<0||l<20){console.warn(`[SoftShadows] Could not find injection point in shadow shader`);return}let u=r.shadowMap.type;s||(r.shadowMap.type=0);let d=o.slice(c,l).includes(`shadowIntensity`)?`return mix( 1.0, PCSS( shadowMap, shadowCoord ), shadowIntensity );`:`return PCSS( shadowMap, shadowCoord );`,f=(o.slice(0,l)+`
`+d+o.slice(l)).replace(`#ifdef USE_SHADOWMAP`,`#ifdef USE_SHADOWMAP
`+H({size:n,samples:t,focus:e},s));return m.shadowmap_pars_fragment=f,U(r,i,a),()=>{m.shadowmap_pars_fragment=o,r.shadowMap.type=u,U(r,i,a)}},[e,n,t]),null}function G(e){let t=T(e.dbId),n=f(e=>e.gl),[r,i]=(0,V.useState)(null),a=t?`${t.gameId}|${t.addedAt}`:null;return(0,V.useEffect)(()=>{if(!t){i(null);return}let e=!0,r=null,a=null;return D(t.gameId,t.addedAt).then(t=>{if(!e||!t)return;a=URL.createObjectURL(t);let o=new Image;o.decoding=`async`,o.onload=()=>{e&&(r=new b(o),r.colorSpace=h,r.anisotropy=Math.min(8,n.capabilities.getMaxAnisotropy()),r.needsUpdate=!0,i(r))},o.src=a}),()=>{e=!1,r?.dispose(),a&&URL.revokeObjectURL(a)}},[a,n]),r}var K=k();function q({tint:e,dark:t,reduced:n,floorY:i,subject:a}){let o=(0,V.useRef)(null),s=(0,V.useRef)(null),c=(0,V.useMemo)(()=>new _,[]),u=(0,V.useRef)(0),{shadowMap:d}=C(),f=d<2048;x((e,t)=>{let r=Math.min(t,1/30);u.current++%20==0&&a.current&&a.current.traverse(e=>{let t=e;if(!t.isMesh)return;let n=t.material.transparent;t.castShadow=!n,t.receiveShadow=!n});let i=o.current;if(i){let t=e.clock.elapsedTime,a=n?0:Math.sin(t*.11)*.45,o=n?0:Math.sin(t*.07+1.3)*.25,s=1-Math.exp(-2.2*r);i.position.x+=(2.6+a-i.position.x)*s,i.position.y+=(4.4+o-i.position.y)*s}}),(0,V.useEffect)(()=>{c.position.set(0,0,0)},[c]);let m=(0,V.useMemo)(()=>J(i),[i]),h=(0,V.useMemo)(()=>{let n=new p(`#05070d`).lerp(new p(e),.03);return new g({color:n,opacity:t?.24:.18,transparent:!0,depthWrite:!1})},[t,e]);return(0,V.useEffect)(()=>()=>m.dispose(),[m]),(0,V.useEffect)(()=>()=>h.dispose(),[h]),(0,K.jsxs)(K.Fragment,{children:[(0,K.jsx)(W,{size:22,samples:f?6:12,focus:.6}),(0,K.jsx)(`ambientLight`,{intensity:t?.32:.4}),(0,K.jsx)(`primitive`,{object:c}),(0,K.jsx)(`directionalLight`,{ref:o,position:[2.6,4.4,3.8],intensity:t?1.45:1.6,color:`#fff4e6`,target:c,castShadow:!0,"shadow-mapSize":[d,d],"shadow-bias":-4e-4,"shadow-normalBias":.025,"shadow-camera-left":-4,"shadow-camera-right":4,"shadow-camera-top":4,"shadow-camera-bottom":-4,"shadow-camera-near":1,"shadow-camera-far":16}),(0,K.jsx)(`directionalLight`,{position:[-4,1.2,2.5],intensity:t?.45:.55,color:`#dcecff`}),(0,K.jsx)(`spotLight`,{ref:s,position:[-1.6,3.2,-3.4],angle:.26,penumbra:.6,decay:0,distance:0,intensity:t?2.6:2.1,color:e,target:c}),(0,K.jsx)(`spotLight`,{position:[2.8,-.6,-3],angle:.6,penumbra:1,decay:0,distance:0,intensity:.9,color:`#ffffff`,target:c}),(0,K.jsxs)(r,{resolution:128,frames:1,children:[(0,K.jsx)(l,{form:`rect`,intensity:2.2,position:[1.5,4,3],scale:[5,1.4,1],color:`#ffffff`}),(0,K.jsx)(l,{form:`rect`,intensity:1.1,position:[-5,1,1],"rotation-y":Math.PI/2,scale:[6,2,1],color:`#dff1fc`}),(0,K.jsx)(l,{form:`rect`,intensity:1,position:[5,0,1],"rotation-y":-Math.PI/2,scale:[6,2,1],color:`#fde6da`}),(0,K.jsx)(l,{form:`ring`,intensity:1.6,position:[-2,2.5,-4],scale:2.2,color:e}),(0,K.jsxs)(`mesh`,{scale:30,children:[(0,K.jsx)(`sphereGeometry`,{}),(0,K.jsx)(`meshBasicMaterial`,{color:t?`#30354a`:`#ece8f3`,side:1})]})]}),(0,K.jsx)(`mesh`,{geometry:m,material:h,receiveShadow:!0}),(0,K.jsx)(O,{position:[0,i+.002,0],opacity:t?.7:.55,scale:5,blur:1.1,far:.7,resolution:512,color:t?`#000000`:`#26304a`}),(0,K.jsx)(O,{position:[0,i+.001,0],opacity:t?.4:.28,scale:8,blur:3,far:2.6,resolution:256,color:t?`#000000`:`#344459`})]})}function J(e){let t=1.5,n=-.7,r=[];for(let t=5;t>n;t-=.5)r.push([t,e]);for(let i=0;i<=16;i++){let a=i/16*(Math.PI/2);r.push([n-Math.sin(a)*t,e+t-Math.cos(a)*t])}for(let n=e+t+.5;n<=e+10;n+=.5)r.push([-2.2,n]);let i=[-9,-3,3,9],a=[];for(let[e,t]of r)for(let n of i)a.push(n,t,e);let o=[],s=i.length;for(let e=0;e<r.length-1;e++)for(let t=0;t<s-1;t++){let n=e*s+t,r=n+1,i=n+s,a=i+1;o.push(n,r,i,r,a,i)}let c=new u;return c.setAttribute(`position`,new d(a,3)),c.setIndex(o),c.computeVertexNormals(),c.getAttribute(`normal`).getY(0)<0&&(o.reverse(),c.setIndex(o),c.computeVertexNormals()),c}var Y=6.4;function X({game:e,spec:t,controller:r,open:a,discOut:s,reduced:l,tint:u,dark:d=!1,onCompiled:p,manualOut:m=!1,onManualPress:h}){let g=o(e,t,`inspect`),_=G(e)??g?.front??null,b=(0,V.useMemo)(()=>_&&h?{texture:_,onPress:h,out:m}:null,[_,h,m]),C=(0,V.useRef)(v()),w=(0,V.useRef)(null),T=(0,V.useRef)(null),E=f(e=>e.camera),D=(0,V.useMemo)(()=>new y,[]),O=(0,V.useRef)(0),k=(0,V.useMemo)(()=>n(8),[]),A=f(e=>e.gl),j=f(e=>e.scene);(0,V.useEffect)(()=>{if(!g)return;let e=!0,t=()=>{e&&p?.()},n=window.setTimeout(t,700);return requestAnimationFrame(()=>{A.compileAsync(j,E).then(t,t)}),()=>{e=!1,window.clearTimeout(n)}},[g,A,j,E,p]);let M=(0,V.useRef)(!l&&I(e.id)),z=(0,V.useRef)(l||M.current?1:0),B=(0,V.useRef)(!l&&R(e.id));return x((n,a)=>{r.update(a,l);let o=Math.max(0,C.current.open.x);if(M.current){let n=S(t)/1.91,i=Math.tan(E.fov*Math.PI/360),a=Math.max(Y*n*r.zoom,t.width*1.14/2/(i*Math.max(.3,E.aspect))*r.zoom);E.position.z=a;let o=k(A.domElement),s=2*a*Math.tan(E.fov*Math.PI/360);if(L({cx:o.left+o.width/2,cy:o.top+o.height/2,h:t.height/s*o.height,yaw:r.yaw,pitch:r.pitch+.04+Math.atan2(E.position.y,a)}),g&&F(),I(e.id)){w.current&&(w.current.visible=!1);return}M.current=!1,w.current&&(w.current.visible=!0)}z.current=l?1:N(z.current,1,B.current?4:3.2,a);let s=1-z.current,c=!l&&r.idleSeconds()>2.5&&!r.dragging?Math.sin(n.clock.elapsedTime*.6)*.07:0,u=l?0:Math.sin(n.clock.elapsedTime*.9)*.02;if(w.current&&(B.current?(w.current.rotation.set(r.pitch+.04-s*.12,r.yaw+c-s*.3,0),w.current.position.set(0,u+s*.18,s*1.5)):(w.current.rotation.set(r.pitch+.04,r.yaw+c-s*.6,0),w.current.position.set(0,u+s*-.25,s*-1.6))),T.current&&(T.current.position.x=i(t)*o),w.current){w.current.updateMatrixWorld(!0),D.setFromObject(w.current);let e=-t.height/2-.14,n=D.isEmpty()?0:Math.max(0,e+.025-D.min.y);O.current=l||n>O.current?n:N(O.current,n,6,a),w.current.position.y+=O.current}let d=Y*(S(t)/1.91)*r.zoom*(1+(t.model===`box`?.85:.24)*o),f=Math.tan(E.fov*Math.PI/360),p=t.width*(1+(t.model===`box`?.5:1)*o)*1.14;if(d=Math.max(d,p/2/(f*Math.max(.3,E.aspect))*r.zoom),E.position.z=l?d:N(E.position.z,d,5,a),E.lookAt(0,0,0),!l&&w.current){let n=k(A.domElement),r=Math.max(.5,E.position.z-w.current.position.z),i=2*r*Math.tan(E.fov*Math.PI/360),a=n.height/i;P(e.id,{cx:n.left+n.width/2+(w.current.position.x+(T.current?.position.x??0))*a,cy:n.top+n.height/2-w.current.position.y*a,h:t.height*a,yaw:w.current.rotation.y,pitch:w.current.rotation.x+Math.atan2(E.position.y,r)})}}),(0,K.jsxs)(K.Fragment,{children:[(0,K.jsx)(q,{tint:u,dark:d,reduced:l,floorY:-t.height/2-.14,subject:w}),(0,K.jsx)(`group`,{ref:w,children:(0,K.jsx)(`group`,{ref:T,children:(0,K.jsx)(c,{spec:t,textures:g,open:a,mediaOut:s,reduced:l,anim:C,manual:b})})})]})}function Z(e){let{controller:t,onToggleOpen:n,tint:r,onOpenManual:i}=e,o=(0,V.useRef)(null),c=(0,V.useRef)(null),l=(0,V.useRef)(0),u=(0,V.useCallback)(()=>{l.current=performance.now()},[]),[d,f]=(0,V.useState)(!1),p=(0,V.useCallback)(()=>f(!0),[]),[m]=(0,V.useState)(()=>I(e.game.id)),[h]=(0,V.useState)(()=>z.getState().gameId===e.game.id);(0,V.useEffect)(()=>{if(!d)return;let t=requestAnimationFrame(()=>{t=requestAnimationFrame(()=>B(e.game.id))});return()=>cancelAnimationFrame(t)},[d,e.game.id]);let g=C(),_=w(e=>e.asleep);(0,V.useEffect)(()=>{},[t]),(0,V.useEffect)(()=>{let e=e=>{let{x:n,y:r}=e.detail;t.nudge(n*.05,r*.03),e.preventDefault()},n=e=>{t.zoomBy(1-e.detail.value*.015),e.preventDefault()};return window.addEventListener(`ibox:analog`,e),window.addEventListener(`ibox:zoom`,n),()=>{window.removeEventListener(`ibox:analog`,e),window.removeEventListener(`ibox:zoom`,n)}},[t]);let v=n=>{n.button===0&&(n.currentTarget.setPointerCapture(n.pointerId),o.current={x:n.clientX,y:n.clientY,t:performance.now()},c.current={...o.current},t.dragStart(),e.onActivity?.())},y=e=>{if(!o.current)return;let n=performance.now();t.dragMove(e.clientX-o.current.x,e.clientY-o.current.y,(n-o.current.t)/1e3),o.current={x:e.clientX,y:e.clientY,t:n}},b=e=>{if(!o.current)return;e.currentTarget.releasePointerCapture(e.pointerId);let n=c.current;n&&i&&Math.abs(l.current-n.t)<120&&Math.hypot(e.clientX-n.x,e.clientY-n.y)<8&&performance.now()-n.t<700&&(l.current=0,i()),c.current=null,performance.now()-o.current.t>90&&t.dragMove(0,0,1),o.current=null,t.dragEnd()};return(0,K.jsxs)(`div`,{"data-focusable":!0,"data-nav-capture":`x`,"data-autofocus":!0,"data-viewer":!0,tabIndex:0,role:`application`,"aria-label":`Boîtier 3D de ${e.game.title}. Glisser ou flèches gauche et droite pour tourner, Entrée pour ouvrir.`,className:`ibox-focusable absolute inset-0 cursor-grab touch-none rounded-xl outline-none active:cursor-grabbing [--ring-radius:var(--radius-xl)]`,onPointerDown:v,onPointerMove:y,onPointerUp:b,onPointerCancel:b,onWheel:e=>{t.zoomBy(e.deltaY>0?1.08:1/1.08)},onKeyDown:r=>{if(r.key===`ArrowLeft`)t.nudge(-Math.PI/4);else if(r.key===`ArrowRight`)t.nudge(Math.PI/4);else if(r.key===`Enter`||r.key===` `)n();else if(r.key===`+`||r.key===`=`)t.zoomBy(1/1.12);else if(r.key===`-`)t.zoomBy(1.12);else return;r.preventDefault(),e.onActivity?.()},onDoubleClick:n,children:[(0,K.jsxs)(a,{flat:!0,shadows:!0,frameloop:!d||_?`never`:g.fps?`demand`:`always`,onCreated:({gl:e})=>s(e,`inspect`),dpr:g.profile===`quality`?[1,2]:g.dpr,camera:{fov:26,position:[0,.15,Y],near:.1,far:50},gl:{antialias:!0,alpha:!0,powerPreference:`high-performance`},style:{borderRadius:`inherit`,touchAction:`none`},children:[d&&!_&&g.fps&&(0,K.jsx)(A,{fps:g.fps}),(0,K.jsx)(X,{...e,tint:r,onCompiled:p,onManualPress:i?u:void 0})]}),(0,K.jsx)(M,{children:!d&&!m&&!h&&(0,K.jsx)(j.div,{"aria-hidden":!0,initial:!1,exit:{opacity:0,transition:{duration:.18}},className:`pointer-events-none absolute inset-0 grid place-items-center`,children:(0,K.jsx)(E,{label:`Préparation du boîtier…`})},`attente`)})]})}export{Z as InspectViewer};