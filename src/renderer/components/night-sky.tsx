import { useEffect, useRef, type ReactNode } from 'react'
import './night-sky.css'

const FRAGMENT = `precision highp float;
uniform vec2 u_size;
uniform float u_time;
uniform vec3 u_colour;
#define PX (1.0 / u_size.y)

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float value = 0.0;
  float weight = 0.5;
  for (int i = 0; i < 5; i++) {
    value += weight * noise(p);
    p = p * 2.02 + vec2(17.1, 9.2);
    weight *= 0.5;
  }
  return value;
}
float grain() {
  return hash(gl_FragCoord.xy * 0.731 + floor(u_time * 12.0) * 1.37) - 0.5;
}

float streak(vec2 p, vec2 head, vec2 tail) {
  vec2 line = tail - head;
  float along = clamp(dot(p - head, line) / dot(line, line), 0.0, 1.0);
  return smoothstep(0.0035, 0.0, length(p - head - line * along)) * (1.0 - along);
}

vec3 scene(vec2 uv, float aspect, float t, vec3 colour) {
  vec2 p = vec2(uv.x * aspect, uv.y);
  float low = 1.0 - uv.y;
  vec3 c = mix(vec3(0.014, 0.018, 0.045), vec3(0.035, 0.05, 0.12), low * low);
  c += colour * 0.2 * pow(low, 4.0);
  c += colour * 0.09 * smoothstep(0.42, 0.8, fbm(p * 1.5 + vec2(t * 0.012, 0.0)));

  for (int i = 0; i < 3; i++) {
    float depth = float(i);
    vec2 grid = p * (22.0 + depth * 20.0) + depth * 13.0;
    vec2 cell = floor(grid);
    float chance = hash(cell + depth);
    vec2 at = 0.2 + 0.6 * vec2(hash(cell + 1.3), hash(cell + 2.7));
    float size = (0.05 + 0.1 * hash(cell + 5.0)) * (1.0 - depth * 0.2);
    float twinkle = 0.5 + 0.5 * sin(t * (1.0 + 3.0 * hash(cell + 8.0)) + chance * 30.0);
    float star = step(0.7, chance) * smoothstep(size, 0.0, length(fract(grid) - at)) * twinkle;
    c += mix(vec3(0.92, 0.95, 1.0), colour, 0.25) * star * (1.0 - depth * 0.25);
  }

  float turn = floor(t / 6.0);
  float flight = fract(t / 6.0) / 0.16;
  if (flight < 1.0) {
    vec2 start = vec2(aspect * (0.35 + 0.55 * hash(vec2(turn, 1.0))), 0.72 + 0.22 * hash(vec2(turn, 2.0)));
    vec2 way = normalize(vec2(-0.85, -0.38));
    vec2 head = start + way * flight * 0.55;
    c += vec3(1.0) * streak(p, head, head - way * 0.16) * sin(flight * 3.1416);
  }
  return c + grain() * 0.035;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  gl_FragColor = vec4(scene(uv, u_size.x / u_size.y, u_time, u_colour), 1.0);
}`

export interface NightSkyProps {
  /** 叠在星空之上的内容。组件本身只负责背景 */
  children?: ReactNode
}

export function NightSky({ children }: NightSkyProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const gl = canvas.getContext('webgl', { antialias: false })
    if (!gl) return

    const compile = (type: number, source: string) => {
      const part = gl.createShader(type)!
      gl.shaderSource(part, source)
      gl.compileShader(part)
      return part
    }
    const program = gl.createProgram()!
    gl.attachShader(program, compile(gl.VERTEX_SHADER, 'attribute vec2 corner; void main() { gl_Position = vec4(corner, 0.0, 1.0); }'))
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    const size = gl.getUniformLocation(program, 'u_size')
    const time = gl.getUniformLocation(program, 'u_time')
    const tone = gl.getUniformLocation(program, 'u_colour')

    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let seen = true

    const draw = (now: number) => {
      frame = 0
      const css = getComputedStyle(canvas).color
      const parts = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
      gl.uniform3fv(tone, css.startsWith('color(') ? parts : parts.map((part) => part / 255))
      gl.uniform2f(size, canvas.width, canvas.height)
      gl.uniform1f(time, still ? 8 : now / 1000)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (seen && !still) frame = requestAnimationFrame(draw)
    }
    const start = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }

    const sized = new ResizeObserver(() => {
      canvas.width = canvas.clientWidth
      canvas.height = canvas.clientHeight
      gl.viewport(0, 0, canvas.width, canvas.height)
      start()
    })
    const watched = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting
      if (seen) start()
    })
    sized.observe(canvas)
    watched.observe(canvas)

    return () => {
      cancelAnimationFrame(frame)
      sized.disconnect()
      watched.disconnect()
    }
  }, [])

  return (
    <section className="dh-night">
      <canvas ref={ref} className="dh-night-art" aria-hidden="true" />
      <div className="dh-night-content">{children}</div>
    </section>
  )
}
