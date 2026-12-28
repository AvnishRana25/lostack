import {
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three'
import { CORE_FRAGMENT, CORE_VERTEX, FIELD_FRAGMENT, FIELD_VERTEX, FLOCK_FRAGMENT, FLOCK_VERTEX } from './shaders'

/**
 * The 3D scene. It knows how to act out each step, and nothing about bookings or verdicts: Scene.tsx tells it which recorded step comes next.
 * Nothing is allocated while a frame is drawn.
 */
export type Cue = 'ask' | 'browse' | 'send' | 'commit' | 'return' | 'drop' | 'retry' | 'duplicate' | 'lookup' | 'answer' | 'recover' | 'tell'
export type Anchor = 'caller' | 'agent' | 'database' | 'way'
export type Stage = {
  /** Acts out one step, and resolves when it's over, or at once when it's interrupted. */
  play: (cue: Cue) => Promise<void>
  /** Back to nothing booked, or to the moment just after the reply was lost. */
  reset: (to: 'start' | 'lost') => void
  pointer: (x: number, y: number) => void
  dispose: () => void
}
type Options = { still: boolean; onPlace: (anchor: Anchor, x: number, y: number) => void; onLost: () => void }

const C = {
  paper: 0xf7f6f2,
  dust: 0x7f837b,
  signal: 0xf7d84c,
  lavender: 0xb9abde,
  green: 0x79c7a4,
  coral: 0xf07768,
  slab: 0x2f322d,
  slabEdge: 0x6a6f66,
  body: 0x33362f,
  path: 0x8a8e85,
}
const FOV = 30
const MOST_PIXELS = 1.75
const FLOCK = 760
const LAYERS = 6
/** On each of the three paths. */
const DOTS = 34
const BARS = 13

type Place = [number, number, number]
type Layout = { caller: Place; agent: Place; database: Place; width: number; height: number; scale: number; lift: number }
/** Side by side on a wide screen, one above the other on a phone. */
const WIDE: Layout = { caller: [-5.6, 0.24, 0], agent: [-0.35, 0.3, 0], database: [5.2, 0.24, 0], width: 15, height: 4.75, scale: 1.14, lift: 1.95 }
const TALL: Layout = { caller: [-0.9, 3.9, 0], agent: [-0.9, 0.85, 0], database: [-0.9, -3.1, 0], width: 6.4, height: 10.4, scale: 1, lift: 2.1 }

/** The same scatter every time, so that the scene looks the same on every visit. */
function scatter(count: number, salt: number): Float32Array {
  let state = salt
  return Float32Array.from({ length: count }, () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 4_294_967_296
  })
}
const cloud = (positions: Float32Array, salt: number) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('aSeed', new BufferAttribute(scatter((positions.length / 3) * 4, salt), 4))
  return geometry
}

/** Exponential ease-out, as in the rest of the site. */
const ease = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t))
const glide = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

/** Lets the page answer a tap or a scroll before the next piece of work. */
const breathe = () => new Promise((done) => setTimeout(done, 0))

export async function createStage(canvas: HTMLCanvasElement, { still, onPlace, onLost }: Options): Promise<Stage> {
  const small = canvas.clientWidth < 600
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: devicePixelRatio < 2, powerPreference: 'high-performance' })
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 80)
  const shared = { uTime: { value: 0 }, uDpr: { value: 1 } }
  const rubbish: { dispose: () => void }[] = [renderer]
  const keep = <T extends { dispose: () => void }>(thing: T): T => {
    rubbish.push(thing)
    return thing
  }
  const glow = (vertexShader: string, fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial =>
    keep(new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, transparent: true, depthWrite: false }))

  scene.add(new AmbientLight(0xffffff, 1.1))
  const key = new DirectionalLight(0xffffff, 2.6)
  key.position.set(-5, 8, 7)
  scene.add(key)

  // The field
  const spots = scatter((small ? 260 : 480) * 3, 7).map((v, i) => (i % 3 === 0 ? (v - 0.5) * 26 : i % 3 === 1 ? (v - 0.5) * 15 : -v * 7 - 0.5))
  scene.add(new Points(keep(cloud(spots, 11)), glow(FIELD_VERTEX, FIELD_FRAGMENT, { uColor: { value: new Color(C.dust) } })))

  await breathe()

  // The caller: a voice
  const caller = new Group()
  const bars = new InstancedMesh(keep(new BoxGeometry(0.085, 1, 0.085)), keep(new MeshLambertMaterial({ color: C.paper })), BARS)
  caller.add(bars)

  // The agent: two bodies, one inside the other
  const agent = new Group()
  const sphere = keep(new IcosahedronGeometry(1, small ? 11 : 20))
  const doubt = { value: 0 }
  const body = (scale: number, phase: number, opacity: number) => {
    const mesh = new Mesh(
      sphere,
      glow(CORE_VERTEX, CORE_FRAGMENT, {
        uDoubt: doubt,
        uPhase: { value: phase },
        uOpacity: { value: opacity },
        uBody: { value: new Color(C.body) },
        uRim: { value: new Color(C.lavender) },
        uLight: { value: new Color(C.paper) },
        uAlarm: { value: new Color(C.signal) },
      }),
    )
    mesh.scale.setScalar(scale)
    return mesh
  }
  const [inner, outer] = [body(0.48, 5, 0.9), body(1.02, 0, 0.82)]
  agent.add(inner, outer)

  await breathe()

  // The database: layers, and a drawer for every row that is saved
  const database = new Group()
  const slab = keep(new BoxGeometry(2.5, 0.2, 1.55))
  const slabMaterial = keep(new MeshLambertMaterial({ color: C.slab }))
  const edges = keep(new EdgesGeometry(slab))
  const edgeMaterial = keep(new LineBasicMaterial({ color: C.slabEdge }))
  for (let i = 0; i < LAYERS; i++) {
    const layer = new Group()
    layer.position.y = (i - (LAYERS - 1) / 2) * 0.31
    layer.add(new Mesh(slab, slabMaterial), new LineSegments(edges, edgeMaterial))
    database.add(layer)
  }
  database.rotation.set(0.42, -0.62, 0)
  const drawerShape = keep(new BoxGeometry(2.3, 0.15, 1.4))
  const makeDrawer = (layer: number): Drawer => {
    const material = keep(new MeshLambertMaterial({ color: C.signal, emissive: C.signal, emissiveIntensity: 0.12 }))
    const drawer = new Mesh(drawerShape, material)
    drawer.position.set(0, (layer - (LAYERS - 1) / 2) * 0.31, 0)
    drawer.visible = false
    database.add(drawer)
    return { drawer, material }
  }
  const drawers = [makeDrawer(3), makeDrawer(1)] as const
  scene.add(caller, agent, database)

  // The ways between them, and three flocks: at most two messages show at once, and a lost one lingers
  const ways = { ask: way(), tell: way(), out: way(), back: way() }
  const dots = new BufferAttribute(new Float32Array(DOTS * 3 * 3), 3)
  const dotted = keep(new BufferGeometry())
  dotted.setAttribute('position', dots)
  const dotMaterial = keep(new PointsMaterial({ color: C.path, sizeAttenuation: false, transparent: true, opacity: 0.55 }))
  scene.add(new Points(dotted, dotMaterial))
  const flocks = [21, 22, 23].map((salt) => {
    const uniforms = {
      uA: { value: new Vector3() },
      uB: { value: new Vector3() },
      uC: { value: new Vector3() },
      uColor: { value: new Color() },
      uDust: { value: new Color(C.dust) },
      uHead: { value: 0 },
      uTail: { value: 0.5 },
      uBreak: { value: 0 },
      uSize: { value: 1 },
    }
    const points = new Points(keep(cloud(new Float32Array((small ? FLOCK / 2 : FLOCK) * 3), salt)), glow(FLOCK_VERTEX, FLOCK_FRAGMENT, uniforms))
    points.frustumCulled = false
    points.visible = false
    scene.add(points)
    return { points, uniforms }
  })
  let turn = 0
  let lastSent = flocks[0]!

  // Movement
  type Tween = { from: number; to: number; at: number; length: number; curve: (t: number) => number; set: (v: number) => void; done: () => void }
  let tweens: Tween[] = []
  let voice = 0.25
  let now = 0
  const box = canvas.getBoundingClientRect()
  let visible = box.bottom > 0 && box.top < innerHeight
  const move = (from: number, to: number, length: number, set: (v: number) => void, curve = ease): Promise<void> => {
    // Nobody is watching, so there is nothing to act out. The story goes on, and the picture is right when they come back.
    if (still || !visible || document.hidden) {
      set(to)
      return Promise.resolve()
    }
    set(from)
    return new Promise((done) => tweens.push({ from, to, at: now, length, curve, set, done }))
  }
  const stopAll = () => {
    const old = tweens
    tweens = []
    for (const t of old) {
      t.set(t.to)
      t.done()
    }
  }

  const fly = async (way: Way, color: number, until = 1.52, length = 1.25) => {
    const flock = flocks[turn++ % flocks.length]!
    lastSent = flock
    const { uniforms, points } = flock
    uniforms.uA.value.copy(way.a)
    uniforms.uB.value.copy(way.b)
    uniforms.uC.value.copy(way.c)
    uniforms.uColor.value.set(color)
    uniforms.uBreak.value = 0
    points.visible = true
    await move(
      0,
      until,
      length,
      (v) => {
        uniforms.uHead.value = v
      },
      glide,
    )
    if (until > 1) points.visible = false
  }
  const open = ({ drawer, material }: Drawer, color: number) => {
    drawer.visible = true
    material.color.set(C.signal)
    material.emissive.set(C.signal)
    return move(0, 1, 0.9, (v) => {
      drawer.position.z = v * 0.86
      if (v > 0.6) {
        material.color.set(color)
        material.emissive.set(color)
      }
    })
  }
  const breakUp = () => {
    const { uniforms } = lastSent
    void move(doubt.value, 1, 1.4, (v) => {
      doubt.value = v
    })
    return move(0, 1, 1.7, (v) => {
      uniforms.uBreak.value = v
    })
  }
  const speak = (to: number) =>
    move(voice, to, 0.5, (v) => {
      voice = v
    })

  const CUES: Record<Cue, () => Promise<unknown>> = {
    ask: async () => {
      void speak(1)
      await fly(ways.ask, C.paper, 1.52, 1.0)
      void speak(0.25)
    },
    browse: async () => {
      await fly(ways.out, C.lavender, 1.52, 0.8)
      await fly(ways.back, C.lavender, 1.52, 0.8)
    },
    send: () => fly(ways.out, C.signal, 1.52, 1.15),
    commit: () => open(drawers[0], C.green),
    return: () => fly(ways.back, C.signal, 0.74, 1.7),
    drop: breakUp,
    retry: () => fly(ways.out, C.signal, 1.52, 1.05),
    duplicate: () => open(drawers[1], C.coral),
    lookup: () => fly(ways.out, C.lavender, 1.52, 1.05),
    answer: () => fly(ways.back, C.green, 1.52, 1.05),
    recover: () =>
      move(doubt.value, 0, 0.8, (v) => {
        doubt.value = v
      }),
    tell: async () => {
      await fly(ways.tell, C.paper, 1.52, 1.0)
    },
  }

  // Drawing
  const helper = new Object3D()
  const aim = { x: 0, y: 0 }
  const seen = { x: 0, y: 0 }
  const spot = new Vector3()
  let distance = 12
  const placeBars = () => {
    for (let i = 0; i < BARS; i++) {
      const envelope = Math.sin(((i + 0.5) / BARS) * Math.PI)
      const beat = 0.5 + 0.5 * Math.sin(now * 5.2 + i * 1.7) * Math.sin(now * 2.1 + i * 0.6)
      helper.position.set((i - (BARS - 1) / 2) * 0.19, 0, 0)
      helper.scale.set(1, 0.14 + envelope * (0.55 + 1.7 * voice * beat), 1)
      helper.updateMatrix()
      bars.setMatrixAt(i, helper.matrix)
    }
    bars.instanceMatrix.needsUpdate = true
  }
  const placed: Record<Anchor, { x: number; y: number }> = { caller: { x: 9, y: 9 }, agent: { x: 9, y: 9 }, database: { x: 9, y: 9 }, way: { x: 9, y: 9 } }
  /** Only says so when a label would really move, because every change makes the page lay itself out. */
  const anchor = (name: Anchor, atX: number, atY: number) => {
    spot.set(atX, atY, 0).project(camera)
    const x = (spot.x + 1) / 2
    const y = (1 - spot.y) / 2
    const old = placed[name]
    if (Math.abs(x - old.x) < 0.0006 && Math.abs(y - old.y) < 0.0006) return
    old.x = x
    old.y = y
    onPlace(name, x, y)
  }
  let layout: Layout = WIDE
  const draw = () => {
    shared.uTime.value = now
    seen.x += (aim.x - seen.x) * 0.05
    seen.y += (aim.y - seen.y) * 0.05
    camera.position.set(seen.x * 0.9, seen.y * 0.5 + 0.25, distance)
    camera.lookAt(0, 0, 0)
    outer.rotation.y = now * 0.09
    inner.rotation.y = -now * 0.16
    placeBars()
    renderer.render(scene, camera)
    // Names go under things, or beside them where things are stacked.
    const [across, down] = layout === WIDE ? [0, 2] : [1.75, 0]
    anchor('caller', layout.caller[0] + across, layout.caller[1] - down)
    anchor('agent', layout.agent[0] + across, layout.agent[1] - down)
    anchor('database', layout.database[0] + across, layout.database[1] - down)
    anchor('way', layout === WIDE ? 2.35 : -0.9, -1.35)
  }

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    layout = w / h > 1.25 ? WIDE : TALL
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    distance = Math.max(layout.height, layout.width / camera.aspect) / 2 / Math.tan((FOV * Math.PI) / 360)
    camera.updateProjectionMatrix()
    for (const [group, at] of [
      [caller, layout.caller],
      [agent, layout.agent],
      [database, layout.database],
    ] as const) {
      group.position.set(...at)
      group.scale.setScalar(layout.scale)
    }
    lay(ways, layout)
    for (const [n, line] of [ways.ask, ways.out, ways.back].entries())
      for (let i = 0; i < DOTS; i++) {
        bezier(line, i / (DOTS - 1), spot)
        dots.setXYZ(n * DOTS + i, spot.x, spot.y, spot.z)
      }
    dots.needsUpdate = true
    for (const { uniforms } of flocks) uniforms.uSize.value = w < 600 ? 0.8 : 1
    draw()
  }

  // Only runs while somebody can see it, and draws fewer pixels if the machine can't keep up.
  let frame = 0
  let last = 0
  let slow = 0
  const setPixels = (ratio: number) => {
    renderer.setPixelRatio(ratio)
    shared.uDpr.value = ratio
    dotMaterial.size = Math.round(1.6 * ratio)
  }
  setPixels(Math.min(devicePixelRatio, MOST_PIXELS))
  const tick = (time: number) => {
    frame = requestAnimationFrame(tick)
    const passed = Math.min((time - last) / 1000, 0.1)
    last = time
    now += passed
    slow = passed > 0.024 ? slow + 1 : Math.max(0, slow - 0.5)
    if (slow > 45 && renderer.getPixelRatio() > 1) {
      setPixels(Math.max(1, renderer.getPixelRatio() - 0.35))
      slow = 0
      resize()
    }
    const ending = tweens
    let finished = 0
    for (const t of ending) {
      const p = Math.min(1, (now - t.at) / t.length)
      t.set(t.from + (t.to - t.from) * t.curve(p))
      if (p === 1) finished++
    }
    if (finished) {
      tweens = ending.filter((t) => now - t.at < t.length)
      for (const t of ending) if (now - t.at >= t.length) t.done()
    }
    draw()
  }
  const start = () => {
    if (!frame && visible && !document.hidden && !still) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  /** Whatever was under way is finished at once, or the story would wait for a clock that has stopped. */
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    stopAll()
  }
  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting
    if (visible) start()
    else stop()
  })
  const sizer = new ResizeObserver(resize)
  const hidden = () => (document.hidden ? stop() : start())
  const contextLost = (event: Event) => {
    event.preventDefault()
    stop()
    stopAll()
    onLost()
  }
  // The graphics card prepares its programs in the background. Drawing first would make the page wait for them.
  await breathe()
  await renderer.compileAsync(scene, camera)
  watcher.observe(canvas)
  sizer.observe(canvas)
  document.addEventListener('visibilitychange', hidden)
  canvas.addEventListener('webglcontextlost', contextLost)
  resize()

  return {
    play: async (cue) => {
      await CUES[cue]()
      if (still) draw()
    },
    reset: (to) => {
      stopAll()
      for (const { points } of flocks) points.visible = false
      drawers[1].drawer.visible = false
      drawers[0].drawer.visible = to === 'lost'
      doubt.value = to === 'lost' ? 1 : 0
      voice = 0.25
      draw()
    },
    pointer: (x, y) => {
      aim.x = x
      aim.y = y
    },
    dispose: () => {
      stop()
      stopAll()
      watcher.disconnect()
      sizer.disconnect()
      document.removeEventListener('visibilitychange', hidden)
      canvas.removeEventListener('webglcontextlost', contextLost)
      bars.dispose()
      for (const thing of rubbish.reverse()) thing.dispose()
    },
  }
}

type Drawer = { drawer: Mesh; material: MeshLambertMaterial }
type Way = { a: Vector3; b: Vector3; c: Vector3 }
const way = (): Way => ({ a: new Vector3(), b: new Vector3(), c: new Vector3() })
const bezier = ({ a, b, c }: Way, t: number, into: Vector3) =>
  into
    .set(0, 0, 0)
    .addScaledVector(a, (1 - t) ** 2)
    .addScaledVector(b, 2 * (1 - t) * t)
    .addScaledVector(c, t * t)

/** Requests go over the top, and answers come back underneath. On a phone, out on the right and back on the left. */
function lay({ ask, tell, out, back }: Record<'ask' | 'tell' | 'out' | 'back', Way>, layout: Layout) {
  const wide = layout === WIDE
  const between = (w: Way, from: Place, to: Place, bend: number, gapFrom: number, gapTo: number) => {
    const along = Math.sign(wide ? to[0] - from[0] : to[1] - from[1])
    if (wide) {
      w.a.set(from[0] + along * gapFrom, from[1], 0)
      w.c.set(to[0] + along * -gapTo, to[1], 0)
      w.b.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + bend, 0.8)
    } else {
      w.a.set(from[0], from[1] + along * gapFrom, 0)
      w.c.set(to[0], to[1] - along * gapTo, 0)
      w.b.set(from[0] + bend, (from[1] + to[1]) / 2, 0.8)
    }
  }
  const { caller, agent, database, lift } = layout
  between(ask, caller, agent, wide ? 0.9 : 0.9, wide ? 1.45 : 0.7, wide ? 1.3 : 0.95)
  between(tell, agent, caller, wide ? -0.9 : -0.9, wide ? 1.3 : 0.95, wide ? 1.45 : 0.7)
  between(out, agent, database, lift, wide ? 1.22 : 0.9, wide ? 1.55 : 0.8)
  between(back, database, agent, -lift, wide ? 1.55 : 0.8, wide ? 1.22 : 0.9)
}
