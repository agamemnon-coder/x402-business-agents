# The shots. Read by desk.py; every function gets the shot's own time in seconds, builds what stands there, and sets the camera.
TEALISH = (.42, .80, .92); LAMPCOL = (1, .87, .73)
on_bill = lambda x, y: ((x - 105) / 100, (148.5 - y) / 100) # millimetres on a bill -> its own units
def mug(loc):
    o = lathe("mug", [(.0, 0), (.0, .36), (.03, .40), (.90, .42), (.93, .41), (.93, .385), (.90, .375), (.10, .35), (.08, 0)], plain("mug", "#1b2932", .32, .4)); place(o, loc); d = lathe("tea", [(.74, .38), (.741, 0)], plain("tea", "#160b05", .05)); place(d, loc)
    a = np.linspace(-1.48, 1.48, 30); place(tube("ear", np.stack([.36 + .30 * np.cos(a), np.zeros(30), .48 + .29 * np.sin(a)], -1), .045, o.data.materials[0]), loc, (0, 0, .5))

def night(t=0, power=520, aim=(0, 0, 0), head=(-1.75, 1.05, 4.6), solid=True, moon=40, angle=80): world(k=.55); room(); lamp(aim=aim, power=power, head=head, solid=solid, col=LAMPCOL, angle=angle); area((7, 7.5, 7), (0, 0, .5), 5, moon * 9, TEALISH)

PILE_TOP = [(("b2", .42, .22, .30), dict(curl=(1, 1, .16), wave=.02)), (("b1", -.55, .30, .42), dict(curl=(-1, 1, .1))), (("big", -.05, -.22, -.13), dict(curl=(1, -1, .14), wave=.012)), (("r0", .42, .40, .35), dict(curl=(0, 1, .20)))]
def evening(fill=95): # everything on the desk but the stack
    r = np.random.default_rng(4); q = Pile((2.6, .9), 2.6); [q.add(LOOKS[r.integers(7)], r.normal(0, .12), r.normal(0, .12), r.normal(.3, .16), curl=(1, -1, r.uniform(0, .1)), wave=.01) for _ in range(9)]
    pen((.55, -1.95, .062), .22, -.012); mug((-2.45, -1.25, 0)); phone((2.45, -1.55, 0), -.42, power=0); area((4.0, -6.5, 4.4), (0, 0, .4), 3, fill, (.55, .78, .95))
OPEN = lambda t: ((lerp(1.35, .95, t / 3), -9.0, 3.6), (-.12, .3, 1.36))
def s_open(t):
    desk(); night(t, power=1250, aim=(.25, -.45, .2), head=(-2.0, .75, 3.55), angle=104); messy((0, 0), 40, 11, PILE_TOP); evening(); camera(*OPEN(t), 35, (0, -.75, .7), 3.6)
def s_macro(t):
    """Down on the paper, the light coming towards us over it: every fibre throws its own shadow. Behind it, the town."""
    desk(); p = messy((0, 0), 30, 11, [(("big", 0, 0, 0), dict(wave=.010, curl=(1, 1, .22)))]); z = p.top[-1][4]; world(k=.3); room(); spot((-1.7, 1.0, z + .46), (.0, -.26, z), 40, 320, LAMPCOL, 1., .025); area((1.5, .5, z + .25), (.1, -.25, z), .5, 3, TEALISH)
    k = t / 3; x = lerp(.10, -.06, k); camera((x, -.84, z + .30), (x * .5 - .01, -.215, z + .05), 35, (0, -.27, z), 6.5, -.03)
def flying(k, c, rot, bend=(.2, .1, .05), n=(43, 61)):
    w, h = SIZE(k); X, Y = np.meshgrid(np.linspace(-.5, .5, n[0]), np.linspace(-.5, .5, n[1])); z = bend[0] * (X * 2) ** 2 + bend[1] * (Y * 2) ** 2 + bend[2] * X * Y * 4 + .012 * np.sin(X * 9 + bend[0] * 30) * np.sin(Y * 7); return place(sheet("fly", pm(k), w, h, z - z.mean(), n=n, thick=.003), c, rot)
def spot(loc, aim, deg, power, col, blend=.35, r=.05):
    L = bpy.data.lights.new("s", "SPOT"); L.energy = power; L.color = col; L.spot_size = math.radians(deg); L.spot_blend = blend; L.shadow_soft_size = r; o = bpy.data.objects.new("s", L); COL.objects.link(o); o.location = loc; o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); return o
def s_refused(t):
    desk(); night(t, power=900, aim=(.4, 0, 0), moon=60); messy((0, .4), 26, 5)
    o = flying("trick", (0, -1.2, 3.35), (1.22, .07, -.34), (.12, .16, .09)); bpy.context.view_layer.update(); at = o.matrix_world @ Vector((*on_bill(105, 194), .0)); r = np.random.default_rng(12)
    for i in range(24): a = r.uniform(0, TAU); d = r.uniform(2.1, 4.8); flying((LOOKS + TILL)[r.integers(10)], (d * math.cos(a) * 1.45, .9 + abs(d * math.sin(a)), r.uniform(.9, 6.0)), tuple(r.uniform(-1.4, 1.4, 3)), tuple(r.uniform(-.25, .25, 3)))
    red_on(at, 1, o.matrix_world); camera((.55, -3.35, 2.70), (at[0] + .02, at[1], at[2] - .05), 62, at, 9, .04)
def beam(loc, aim, deg, power, col, up, r=.003):
    """A projector: a light that throws a picture (beam.png), the right way up on the paper it hits."""
    o = spot(loc, aim, deg * 1.5, power, col, 0, r); L = o.data; f_ = (Vector(aim) - Vector(loc)).normalized(); r_ = f_.cross(Vector(up)).normalized(); o.rotation_mode = "XYZ"; bpy.context.view_layer.update(); o.matrix_world = Matrix.Translation(loc) @ Matrix((r_, r_.cross(f_), -f_)).transposed().to_4x4()
    L.use_nodes = True; t = L.node_tree; e = next(n for n in t.nodes if n.type == "EMISSION"); tc = t.nodes.new("ShaderNodeTexCoord"); x = t.nodes.new("ShaderNodeSeparateXYZ"); t.links.new(tc.outputs["Normal"], x.inputs[0]); k = .5 / math.tan(math.radians(deg / 2)); out = []
    for i, sg in ((0, 1), (1, 1)):
        d = t.nodes.new("ShaderNodeMath"); d.operation = "DIVIDE"; t.links.new(x.outputs[i], d.inputs[0]); ab = t.nodes.new("ShaderNodeMath"); ab.operation = "ABSOLUTE"; t.links.new(x.outputs[2], ab.inputs[0]); t.links.new(ab.outputs[0], d.inputs[1]); m = t.nodes.new("ShaderNodeMath"); m.operation = "MULTIPLY_ADD"; t.links.new(d.outputs[0], m.inputs[0]); m.inputs[1].default_value = k * sg; m.inputs[2].default_value = .5; out.append(m.outputs[0])
    c = t.nodes.new("ShaderNodeCombineXYZ"); t.links.new(out[0], c.inputs[0]); t.links.new(out[1], c.inputs[1]); im = t.nodes.new("ShaderNodeTexImage"); im.image = bpy.data.images.load(os.path.join(TEX, "beam.png"), check_existing=True); im.extension = "CLIP"; t.links.new(c.outputs[0], im.inputs[0]); t.links.new(im.outputs[0], e.inputs["Strength"]); return o
def red_on(at, k, pose=None):
    """The light turns on it: a hard red bar on the account it asks for, the account on file in light under it; cold on its edge."""
    if k > 0:
        n = (pose.to_3x3() @ Vector((0, 0, 1))).normalized(); up = (pose.to_3x3() @ Vector((0, 1, 0))).normalized(); beam(at + n * 3.2 - up * .5 + Vector((-.9, 0, 0)), at, 17.4, 430 * k, (1, .010, .004), up)
        spot((-1.7, -3.1, 2.0), at, 44, 26 * k, (1, .012, .004), 1., .3)
    spot((3.4, -.4, 5.6), (0, -1.2, 3.4), 50, 420, (.55, .80, 1), .8, .3); area((.6, -6, 5), at, 1.6, lerp(26, 4, k), (.62, .82, 1))
REFUSED = ((.75, -3.75, 2.62), Vector((0, -1.2, 3.35)))
def s_lift(t):
    """The stack lifts, files itself in the air, the small ones shoot off, and one stops dead."""
    dt = 1 / FPS; desk(); r = np.random.default_rng(21); p = messy((0, 0), 40, 11, PILE_TOP); evening(lerp(95, 14, seg(t, 3.28, 3.42))); top = p.top; N = len(top)
    names = [q[0] for q in top]; bad = N - 9; o_ = top[bad][5]; o_.data.materials[0] = pm("trick"); order = r.permutation(N); w_ = int(np.where(order == N * 2 // 3)[0][0]); order[w_], order[bad] = order[bad], order[w_]
    stop = Matrix.Translation((0, -1.2, 3.35)) @ Matrix.Rotation(-.34, 4, "Z") @ Matrix.Rotation(.07, 4, "Y") @ Matrix.Rotation(1.22, 4, "X")
    for i, (k, x, y, rz, zz, o) in enumerate(top):
        up = N - 1 - i; s0 = .14 + up * .017 + r.uniform(0, .05); dur = 1.05 + r.uniform(0, .12); q0 = Matrix.Rotation(rz, 4, "Z").to_quaternion(); slot = int(order[i]); sx = lerp(-3.7, 3.7, slot / (N - 1)); ax = Vector(r.normal(0, 1, 3)).normalized(); spin = r.uniform(.4, 1.2); sw = r.uniform(-1, 1); go_ = 2.12 + (N - 1 - slot) * .017
        q1 = (Matrix.Rotation(-.95 - .05 * sx, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X")).to_quaternion()
        def at(u, x=x, y=y, s0=s0, dur=dur, q0=q0, q1=q1, sx=sx, ax=ax, spin=spin, sw=sw, go_=go_, bad_=(i == bad), big_=(k == "big"), up_=up):
            e = seg(u, s0, s0 + dur); k_ = e * e * e * (e * (6 * e - 15) + 10); a = math.sin(math.pi * k_); P0 = Vector((x, y, .002)); P1 = Vector((sx + .10 * (u - 2), 3.1 - .07 * sx * sx, 3.2 + .05 * math.sin(3 * sx + 2 * u))); P = P0.lerp(P1, k_) + Vector((.9 * a + 1.5 * a * math.sin(up_ * .33 + 3.2 * k_), -.8 * a + .9 * a * math.cos(up_ * .33 + 3.2 * k_), 1.0 * a)); Q = q0.slerp(q1 if q0.dot(q1) > 0 else -q1, k_); Q = Matrix.Rotation(spin * a, 4, ax).to_quaternion() @ Q
            if bad_: # it sets off with the others, comes forward, and stops as if it hit glass
                v = max(0, u - 2.5); g = 1 - math.exp(-3.6 * v) * (1 + 3.6 * v) if v < .9 else 1 - math.exp(-3.24) * 4.24 * math.exp(-9 * (v - .9)); sl, sq, _ = stop.decompose(); P = P.lerp(sl, g); Q = Q.slerp(sq if Q.dot(sq) > 0 else -sq, g); w_ = max(0, v - .9); Q = Matrix.Rotation(.05 * math.exp(-4 * w_) * math.sin(17 * w_), 4, "Y").to_quaternion() @ Q
            elif not big_: v = max(0, u - go_); P += Vector((9.5 * v ** 2.1, 1.1 * v * v, 1.4 * v * v)); Q = Matrix.Rotation(-min(1.0, 1.7 * v), 4, "Z").to_quaternion() @ Q
            return Matrix.Translation(P) @ Q.to_matrix().to_4x4()
        e = seg(t, s0, s0 + dur); free = io(seg(e, 0, .28)); me = o.data; n = len(me.vertices); co = np.empty(n * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3); w, h = SIZE(k); X, Y = co[:, 0] / w * 2, co[:, 1] / h * 2; a = math.sin(math.pi * e); v = 0 if k == "big" else max(0, t - go_); b1, b2, b3 = r.uniform(-1, 1, 3)
        air = (.05 + .24 * a + .22 * min(1, v * 2)) * (b1 * X * X + b2 * Y * Y * 1.2 + b3 * X * Y) + .03 * a * np.sin(4 * Y + 9 * t + i); home = co[:, 2].copy(); flap = .10 * io(seg(t, 0, s0)) * (1 - free) * np.clip((X * b1 + Y * b2 - .3), 0, 2) ** 2 * (.6 + .4 * math.sin(13 * t + i)) * (up < 14)
        if i == bad and t > 2.5: air = lerp(air, .12 * X * X + .16 * Y * Y + .09 * X * Y - .1, io(seg(t, 2.5, 3.3)))
        m0 = home.mean(); co[:, 2] = lerp(home + flap, air + m0 * (1 - free), free); me.vertices.foreach_set("co", co.ravel()); me.update()
        if t > go_ + .95 and k != "big" and i != bad: bpy.data.objects.remove(o); continue
        moving(o, at, t, dt)
    red = seg(t, 3.28, 3.42); mark = stop @ Vector((*on_bill(105, 194), 0)); night(t, power=lerp(1250, 800, red), aim=(.25, -.45, .2), head=(-2.0, .75, 3.55), angle=104)
    row = io(seg(t, .4, 1.5)) * (1 - red) # a cold light along the row while it files itself
    if row > 0: spot((6.5, -2.5, 7.5), (-.3, 2.8, 3.2), 62, 2600 * row, (.66, .86, 1), .8, .4)
    if t > 2: red_on(mark, red, stop)
    def eye(u):
        e0, l0 = OPEN(u * .5); wide, lw = Vector((1.3 - .25 * u, -10.4, 2.7)), Vector((0, .8, 2.75)); k1, k2 = io(seg(u, .25, 1.7)), io(seg(u, 2.35, 3.4)); push = .10 * (u - 4)
        return Vector(e0).lerp(wide, k1).lerp(Vector((.55, -3.35 + push, 2.70)), k2), Vector(l0).lerp(lw, k1).lerp(Vector((mark[0] + .02, mark[1], mark[2] - .05)), io(seg(u, 2.35, 3.15)))
    a, b = eye(t); f = Vector((0, -.6, .8)).lerp(Vector((0, 1.0, 3)), io(seg(t, .4, 1.6))).lerp(mark, io(seg(t, 2.3, 3.05))); c = camera(a, b, lerp(35, 62, io(seg(t, 2.1, 3.3))), f, lerp(2.4, 9, io(seg(t, 2.9, 3.5)))); moving(c, lambda u: sight(*eye(u), .04 * io(seg(u, 2.2, 3.3))), t, dt)
def s_phone(t):
    desk(); night(t, power=420, aim=(-.9, .9, .0), head=(-2.2, 1.9, 3.0), solid=False, moon=90); messy((-2.3, 1.5), 24, 9); pen((.62, -.42, .062), 1.25, -.012); phone((0, 0, .0), .0, "phone-home", power=1.5); area((-1.5, 2.6, 1.3), (0, .3, .1), .7, 9, TEALISH)
    camera((lerp(.09, .03, t / 3), -1.0, 1.10), (.0, -.41, .085), 54, (0, -.40, .09), 6.5, -.03)
def s_sign(t):
    desk(); night(t, power=330, aim=(0, -.3, 0), head=(-2.6, 1.3, 1.9), solid=False, moon=80, angle=60); p = Pile((0, 0)); p.add("big", 0, 0, 0, wave=.006); z = p.top[-1][4] + .004; c = (0, -.295); R = .82; up = lerp(.66, .76, t / 3)
    blank(c, R, z, metal("blank", "#9fb0b8", .4)); seal(c, R, z, up); a = TAU / 4 - TAU * up; tip = (c[0] + R * .80 * math.cos(a), c[1] + R * .80 * math.sin(a), z + .0045); pen(tip, 2.86, .62, .1)
    camera((.25, -2.25, 1.55), (-.16, -.34, z), 48, (tip[0], tip[1], z + .02), 6.5)
def s_end(t):
    size = (6.0, 3.3); desk(1., (0, .0), size); world("#2b3d49", .6); room(1.); sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 7; sun.angle = .025; sun.color = (1, .80, .58); o = bpy.data.objects.new("sun", sun); COL.objects.link(o); o.rotation_euler = (Vector((-.62, -1, -.42))).to_track_quat("-Z", "Y").to_euler()
    lamp(on=False, head=(-3.3, 2.7, 4.3), aim=(-2.4, 1.4, 0), base=(-5.0, 3.4)); pen((2.3, -1.72, .062), .30, -.012); camera((0, -4.3, 8.6), (0, -.04, 0), 50, (0, 0, 0), 5)
EXPOSURE = dict(macro=.45, sign=.7, end=.8, phone=.5, refused=.5, lift=.5, open=.5)
SHOTS = {k[2:]: v for k, v in list(globals().items()) if k.startswith("s_")}
