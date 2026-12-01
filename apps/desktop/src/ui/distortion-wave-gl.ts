/**
 * Overlay painter for the distortion wave. The shader draws the glass band,
 * the chromatic edges, and a few dust motes. It does not sample the page:
 * the element's own pixels are displaced by an SVG filter beside this canvas.
 * If the context or the shader cannot be created, the caller uses CSS only.
 */

import { clamp01, parseCssColor, rgbCss, type ResolvedAxis, type Rgb } from "./distortion-timing";

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform float uCentre;
uniform float uIntensity;
uniform float uAxis;
uniform float uTime;
uniform float uAspect;
uniform float uLight;
uniform vec3 uTint0;
uniform vec3 uTint1;
uniform vec3 uTint2;

float hash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

void main() {
  float along = uAxis < 0.5 ? vUv.x : (1.0 - vUv.y);
  float across = uAxis < 0.5 ? vUv.y : vUv.x;
  float band = along - uCentre;
  float body = exp(-band * band * 7.5);
  float frost = exp(-band * band * 48.0);
  float lead = exp(-pow(band - 0.11, 2.0) * 280.0);
  float trail = exp(-pow(band + 0.11, 2.0) * 280.0);

  float shift = 0.5 + 0.5 * sin(band * 16.0 + across * 7.0 + uTime * 2.4);
  float shift2 = 0.5 + 0.5 * sin(across * 11.0 - band * 5.0 - uTime * 1.6);
  vec3 colour = mix(uTint0, uTint1, shift);
  colour = mix(colour, uTint2, shift2 * 0.65);
  vec3 frostTint = mix(vec3(1.0), vec3(0.93, 0.95, 1.0), uLight);
  colour = mix(colour, frostTint, frost * (uLight > 0.5 ? 0.42 : 0.62));
  colour += vec3(0.95, 0.24, 0.2) * lead;
  colour += vec3(0.28, 0.86, 1.0) * trail;

  float dust = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float h1 = hash(fi + 1.7);
    float h2 = hash(fi * 3.1 + 8.2);
    float drift = sin(uTime * (0.85 + h1) + fi * 1.4) * 0.028;
    float px = uCentre + (h1 - 0.5) * 0.2 + drift;
    float py = mix(0.16, 0.84, h2);
    vec2 p = uAxis < 0.5 ? vec2(px, py) : vec2(py, 1.0 - px);
    vec2 d = (vUv - p) * vec2(max(uAspect, 0.35), 1.0);
    float glow = exp(-dot(d, d) * 11000.0);
    float life = smoothstep(0.2, 0.0, abs(px - uCentre));
    dust += glow * life * (0.45 + 0.55 * h2);
  }
  colour += vec3(1.0) * dust;

  float alpha = (body * 0.72 + frost * 0.55 + lead * 0.9 + trail * 0.85 + dust * 1.6) * uIntensity;
  if (uLight > 0.5) alpha *= 0.9;
  alpha = clamp(alpha, 0.0, 0.92);
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

export interface WavePaint {
  centre: number;
  intensity: number;
  axis: ResolvedAxis;
  time: number;
  light: boolean;
  tints: readonly [Rgb, Rgb, Rgb];
}

export interface WavePainter {
  draw(frame: WavePaint): void;
  dispose(): void;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createWavePainter(canvas: HTMLCanvasElement): WavePainter | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
  } catch {
    gl = null;
  }
  if (!gl) return null;

  const vert = compile(gl, gl.VERTEX_SHADER, VERT);
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

  const loc = {
    centre: gl.getUniformLocation(program, "uCentre"),
    intensity: gl.getUniformLocation(program, "uIntensity"),
    axis: gl.getUniformLocation(program, "uAxis"),
    time: gl.getUniformLocation(program, "uTime"),
    aspect: gl.getUniformLocation(program, "uAspect"),
    light: gl.getUniformLocation(program, "uLight"),
    tint0: gl.getUniformLocation(program, "uTint0"),
    tint1: gl.getUniformLocation(program, "uTint1"),
    tint2: gl.getUniformLocation(program, "uTint2"),
  };

  const context = gl;
  let dead = false;
  return {
    draw(frame: WavePaint) {
      const width = Math.max(1, Math.round(canvas.clientWidth));
      const height = Math.max(1, Math.round(canvas.clientHeight));
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const pixelW = Math.max(1, Math.round(width * ratio));
      const pixelH = Math.max(1, Math.round(height * ratio));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      context.viewport(0, 0, canvas.width, canvas.height);
      context.useProgram(program);
      context.bindBuffer(context.ARRAY_BUFFER, buffer);
      context.enableVertexAttribArray(0);
      context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);
      context.enable(context.BLEND);
      context.blendFunc(context.SRC_ALPHA, context.ONE_MINUS_SRC_ALPHA);
      context.clearColor(0, 0, 0, 0);
      context.clear(context.COLOR_BUFFER_BIT);
      context.uniform1f(loc.centre, frame.centre);
      context.uniform1f(loc.intensity, clamp01(frame.intensity));
      context.uniform1f(loc.axis, frame.axis === "y" ? 1 : 0);
      context.uniform1f(loc.time, frame.time);
      context.uniform1f(loc.aspect, width / height);
      context.uniform1f(loc.light, frame.light ? 1 : 0);
      context.uniform3f(loc.tint0, frame.tints[0][0], frame.tints[0][1], frame.tints[0][2]);
      context.uniform3f(loc.tint1, frame.tints[1][0], frame.tints[1][1], frame.tints[1][2]);
      context.uniform3f(loc.tint2, frame.tints[2][0], frame.tints[2][1], frame.tints[2][2]);
      context.drawArrays(context.TRIANGLES, 0, 6);
    },
    dispose() {
      if (dead) return;
      dead = true;
      context.deleteBuffer(buffer);
      context.deleteProgram(program);
    },
  };
}

export function readThemeAccent(): Rgb {
  if (typeof document === "undefined") return [0.73, 0.7, 1];
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--accent");
  return parseCssColor(raw) ?? [0.73, 0.7, 1];
}

export function themeIsLight(): boolean {
  if (typeof document === "undefined") return false;
  return getComputedStyle(document.documentElement).colorScheme === "light";
}

/** Keep the CSS variables in step with the shader tints, for the fallback band. */
export function applyTintVars(host: HTMLElement, tints: readonly [Rgb, Rgb, Rgb], light: boolean): void {
  host.style.setProperty("--dw-a", rgbCss(tints[0], light ? 0.72 : 0.88));
  host.style.setProperty("--dw-b", rgbCss(tints[1], light ? 0.76 : 0.94));
  host.style.setProperty("--dw-c", rgbCss(tints[2], light ? 0.68 : 0.86));
  host.style.setProperty("--dw-lead", rgbCss([1, 0.22, 0.16], 0.96));
  host.style.setProperty("--dw-trail", rgbCss([0.15, 0.9, 1], 0.96));
  host.style.setProperty("--dw-rim-colour", rgbCss(tints[1], 1));
  host.style.setProperty("--dw-frost", light ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.78)");
}
