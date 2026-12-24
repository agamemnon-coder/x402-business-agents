# "The machine": Purser as one exact instrument, drawn by Blender's Cycles. Real light, real thickness, one lens.
# Run: python machine.py <assets dir> <out dir> <shot[,shot]> [--size 1920x1080] [--spp 160] [--frames 0-104] [--fps 30]
# A length of 1 is ten centimetres: a bill is 2.1 by 2.97. z is up; bills travel along x.
import json, math, os, sys, time
import bpy, numpy as np
from mathutils import Vector
from scipy.spatial import cKDTree

A, OUT, SHOTS = sys.argv[1], sys.argv[2], sys.argv[3].split(",")
def opt(n, d): return sys.argv[sys.argv.index("--" + n) + 1] if "--" + n in sys.argv else d
W, H = map(int, opt("size", "1920x1080").split("x")); SPP = int(opt("spp", "160")); FPS = int(opt("fps", "30")); os.makedirs(OUT, exist_ok=True)
TEAL, RED, COOL, WARM = (.02, .85, .74), (1., .045, .015), (.78, .89, 1.), (1., .86, .68)
D = bpy.data

# ---- Bench ----
def reset(ground=(.0016, .0030, .0055)):
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.engine = "CYCLES"; c = s.cycles
    c.device = "CPU"; c.samples = SPP; c.use_adaptive_sampling = True; c.adaptive_threshold = .04; c.use_denoising = True; c.denoiser = "OPENIMAGEDENOISE"; c.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    c.max_bounces = 8; c.diffuse_bounces = 2; c.glossy_bounces = 5; c.transmission_bounces = 8; c.transparent_max_bounces = 12; c.caustics_reflective = False; c.caustics_refractive = False; c.sample_clamp_indirect = 6; c.blur_glossy = .4
    crop = opt("crop", "") # x0,x1,y0,y1 from 0 to 1: only that part, at the full number of pixels
    if crop: s.render.use_border = s.render.use_crop_to_border = True; s.render.border_min_x, s.render.border_max_x, s.render.border_min_y, s.render.border_max_y = map(float, crop.split(","))
    r = s.render; r.resolution_x, r.resolution_y, r.resolution_percentage = W, H, 100; r.fps = FPS; r.threads_mode = "AUTO"; r.use_persistent_data = False; r.image_settings.file_format = "PNG"; r.image_settings.color_depth = "8"
    s.view_settings.view_transform = "AgX"; s.view_settings.look = "AgX - Medium High Contrast"; w = D.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (*ground, 1); return s
def nodes(name):
    m = D.materials.new(name); m.use_nodes = True; t = m.node_tree; return m, t, t.nodes["Principled BSDF"]
def add(t, kind, **kw):
    n = t.nodes.new(kind)
    for k, v in kw.items():
        if k == "inp":
            for a, b in v.items(): n.inputs[a].default_value = b
        else: setattr(n, k, v)
    return n
def picture(t, name, data=False, uv=None):
    n = add(t, "ShaderNodeTexImage", interpolation="Cubic", extension="CLIP"); n.image = D.images.load(os.path.join(A, name + ".png"), check_existing=True); n.image.colorspace_settings.name = "Non-Color" if data else "sRGB"
    if uv: t.links.new(uv, n.inputs[0])
    return n
def grain(t, stretch, scale, lo, hi, detail=6):
    """Noise stretched along one way of the thing itself: how a brush leaves metal."""
    c = add(t, "ShaderNodeTexCoord"); m = add(t, "ShaderNodeMapping", inp={"Scale": stretch}); n = add(t, "ShaderNodeTexNoise", inp={"Scale": scale, "Detail": detail, "Roughness": .62}); r = add(t, "ShaderNodeMapRange", inp={"From Min": .3, "From Max": .7, "To Min": lo, "To Max": hi})
    t.links.new(c.outputs["Object"], m.inputs[0]); t.links.new(m.outputs[0], n.inputs["Vector"]); t.links.new(n.outputs[0], r.inputs[0]); return n, r
def obsidian():
    m, t, b = nodes("obsidian"); b.inputs["Base Color"].default_value = (.0035, .0045, .006, 1); b.inputs["IOR"].default_value = 1.55; b.inputs["Specular IOR Level"].default_value = .62
    _, r = grain(t, (1, 1, 1), 2.2, .06, .085, 8); t.links.new(r.outputs[0], b.inputs["Roughness"]); return m
def metal(col=(.60, .625, .65), way=(1, 60, 60), rough=(.17, .33), bump=.10, scale=6, name="metal"):
    m, t, b = nodes(name); b.inputs["Base Color"].default_value = (*col, 1); b.inputs["Metallic"].default_value = 1; n, r = grain(t, way, scale, *rough); t.links.new(r.outputs[0], b.inputs["Roughness"])
    if bump: u = add(t, "ShaderNodeBump", inp={"Strength": bump, "Distance": .004}); t.links.new(n.outputs[0], u.inputs["Height"]); t.links.new(u.outputs[0], b.inputs["Normal"])
    return m
def paper(name, uvm="UVMap"):
    m, t, b = nodes("paper-" + name); uv = add(t, "ShaderNodeUVMap", uv_map=uvm); p = picture(t, name, uv=uv.outputs[0]); b.inputs["Roughness"].default_value = .82; b.inputs["Specular IOR Level"].default_value = .25; b.inputs["Subsurface Weight"].default_value = .0
    c = add(t, "ShaderNodeTexCoord"); n1 = add(t, "ShaderNodeTexNoise", inp={"Scale": 95, "Detail": 7, "Roughness": .7}); n2 = add(t, "ShaderNodeTexNoise", inp={"Scale": 9, "Detail": 3}); mx = add(t, "ShaderNodeMath", operation="MULTIPLY_ADD", inp={1: 6.}); u = add(t, "ShaderNodeBump", inp={"Strength": .30, "Distance": .0045})
    for n in (n1, n2): t.links.new(c.outputs["Object"], n.inputs["Vector"])
    t.links.new(n2.outputs[0], mx.inputs[0]); t.links.new(n1.outputs[0], mx.inputs[2]); t.links.new(mx.outputs[0], u.inputs["Height"]); t.links.new(u.outputs[0], b.inputs["Normal"]); t.links.new(p.outputs[0], b.inputs["Base Color"]); return m
def glow(col, power, name="glow"):
    m, t, b = nodes(name); b.inputs["Base Color"].default_value = (0, 0, 0, 1); b.inputs["Emission Color"].default_value = (*col, 1); b.inputs["Emission Strength"].default_value = power; return m

def smooth(o, angle=35):
    for p in o.data.polygons: p.use_smooth = True
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.shade_auto_smooth(angle=math.radians(angle)); o.select_set(False); return o
def link(o): bpy.context.collection.objects.link(o); return o
def box(size, at, mat, bevel=.02, seg=5, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0)); o = bpy.context.object; o.data.transform(__import__("mathutils").Matrix.Diagonal((*size, 1))); o.location = at; o.rotation_euler = rot; o.data.materials.append(mat)
    if bevel: b = o.modifiers.new("b", "BEVEL"); b.width = bevel; b.segments = seg; b.limit_method = "NONE"; b.harden_normals = True
    for p in o.data.polygons: p.use_smooth = True
    return o
def rod(r, h, at, mat, bevel=.01, rot=(0, 0, 0), r2=None, n=128):
    bpy.ops.mesh.primitive_cone_add(vertices=n, radius1=r, radius2=r if r2 is None else r2, depth=h, location=at, rotation=rot); o = bpy.context.object; o.data.materials.append(mat)
    if bevel: b = o.modifiers.new("b", "BEVEL"); b.width = bevel; b.segments = 4; b.limit_method = "ANGLE"; b.angle_limit = math.radians(40)
    return smooth(o)
def mesh(name, v, f, mat, uv=None, smooth_=True):
    m = D.meshes.new(name); v = np.asarray(v, np.float32); f = np.asarray(f, np.int32); m.vertices.add(len(v)); m.vertices.foreach_set("co", v.ravel()); m.loops.add(f.size); m.loops.foreach_set("vertex_index", f.ravel()); m.polygons.add(len(f)); m.polygons.foreach_set("loop_start", np.arange(0, f.size, 4, dtype=np.int32))
    if uv is not None: m.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uv, np.float32)[f.ravel()].ravel())
    m.update(); m.validate()
    if smooth_: m.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
    m.materials.append(mat); return link(D.objects.new(name, m))
def grid(nx, ny): i, j = np.meshgrid(np.arange(nx - 1), np.arange(ny - 1), indexing="ij"); a = (i * ny + j).ravel(); return np.stack([a, a + ny, a + ny + 1, a + 1], 1)
def sheet(mat, place, lift=lambda u, v: 0 * u, n=(120, 160), thick=.0035):
    """A bill as a thin sheet: lift(u, v) is how high each point stands, u along its width, v up its length."""
    u, v = np.meshgrid(np.linspace(0, 1, n[0]), np.linspace(0, 1, n[1]), indexing="ij"); co = np.stack([(u - .5) * 2.1, (v - .5) * 2.97, lift(u, v)], -1).reshape(-1, 3)
    o = mesh("bill", co, grid(*n), mat, np.stack([u, v], -1).reshape(-1, 2)); s = o.modifiers.new("s", "SOLIDIFY"); s.thickness = thick; o.location, o.rotation_euler = place; return o
def lamp(at, to, size, power, col=COOL, spread=180, shape="RECTANGLE", seen=False):
    l = D.lights.new("l", "AREA"); l.shape = shape; l.size, l.size_y = size; l.energy = power; l.color = col; l.spread = math.radians(spread); o = link(D.objects.new("l", l)); o.location = at; o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler(); o.visible_camera = seen; return o
def soft(at, to, size, power, col=COOL, edge=1.6):
    """A silk: a large light that fades to nothing at its edges, for what shines."""
    m = D.materials.new("silk"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); o = add(t, "ShaderNodeOutputMaterial"); u = add(t, "ShaderNodeUVMap", uv_map="UVMap"); v = add(t, "ShaderNodeVectorMath", operation="MULTIPLY_ADD", inp={1: (2, 2, 0), 2: (-1, -1, 0)}); l = add(t, "ShaderNodeSeparateXYZ"); t.links.new(u.outputs[0], v.inputs[0]); t.links.new(v.outputs[0], l.inputs[0]); f = []
    for i in (0, 1): q = add(t, "ShaderNodeMath", operation="MULTIPLY"); t.links.new(l.outputs[i], q.inputs[0]); t.links.new(l.outputs[i], q.inputs[1]); w = add(t, "ShaderNodeMath", operation="SUBTRACT", inp={0: 1.}); t.links.new(q.outputs[0], w.inputs[1]); z = add(t, "ShaderNodeMath", operation="POWER", inp={1: edge}, use_clamp=True); t.links.new(w.outputs[0], z.inputs[0]); f.append(z)
    k = add(t, "ShaderNodeMath", operation="MULTIPLY"); t.links.new(f[0].outputs[0], k.inputs[0]); t.links.new(f[1].outputs[0], k.inputs[1]); g = add(t, "ShaderNodeMath", operation="MULTIPLY", inp={1: power}); t.links.new(k.outputs[0], g.inputs[0]); e = add(t, "ShaderNodeEmission", inp={0: (*col, 1)}); t.links.new(g.outputs[0], e.inputs[1]); t.links.new(e.outputs[0], o.inputs[0])
    w, h = size; q = mesh("silk", [(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], m, [(0, 0), (1, 0), (1, 1), (0, 1)]); q.location = at; q.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler(); q.visible_camera = False; q.visible_shadow = False; return q
def camera(at, to, mm, f, focus=None, roll=0, blades=9):
    c = D.cameras.new("c"); c.lens = mm; c.sensor_width = 36; c.dof.use_dof = True; c.dof.aperture_fstop = f; c.dof.aperture_blades = blades; c.clip_start = .01; o = link(D.objects.new("c", c)); bpy.context.scene.camera = o; aim(o, at, to, roll); c.dof.focus_distance = (Vector(focus or to) - Vector(at)).length; return o
def aim(o, at, to, roll=0): o.location = at; o.rotation_euler = ((Vector(to) - Vector(at)).to_track_quat("-Z", "Y") @ __import__("mathutils").Quaternion((0, 0, 1), roll)).to_euler()
def lit(mask, col, power, size, at, rot, under=None):
    """Light in the shape of a drawing, on a sheet of its own."""
    m = D.materials.new("lit-" + mask); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); o = add(t, "ShaderNodeOutputMaterial"); p = picture(t, mask, True); e = add(t, "ShaderNodeEmission", inp={0: (*col, 1), 1: power}); c = add(t, "ShaderNodeBsdfTransparent"); x = add(t, "ShaderNodeMixShader")
    t.links.new(p.outputs[0], x.inputs[0]); t.links.new(c.outputs[0], x.inputs[1]); t.links.new(e.outputs[0], x.inputs[2]); t.links.new(x.outputs[0], o.inputs[0]); w, h = size; q = mesh("lit", [(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], m, [(0, 0), (1, 0), (1, 1), (0, 1)]); q.location, q.rotation_euler = at, rot; q.visible_shadow = False; return q

def word(text, size, at, rot, deep):
    """Real letters, to cut out of a thing: the house's own type, at its own weight."""
    from fontTools.ttLib import TTFont
    from fontTools.varLib.instancer import OverlapMode, instantiateVariableFont
    path = os.path.join(A, "mona.ttf")
    if not os.path.exists(path): f = TTFont(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../src/ui/mona-sans.woff2")); f = instantiateVariableFont(f, {x.axisTag: {"wght": 760, "wdth": 112}.get(x.axisTag, x.defaultValue) for x in f["fvar"].axes}, overlap=OverlapMode.REMOVE); f.flavor = None; f.save(path)
    c = D.curves.new("word", "FONT"); c.body = text; c.font = D.fonts.load(path); c.size = size; c.align_x = "CENTER"; c.align_y = "CENTER"; c.extrude = deep; c.space_character = .97; c.resolution_u = 16; o = link(D.objects.new("word", c)); bpy.context.view_layer.update(); m = D.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); D.objects.remove(o); w = link(D.objects.new("word", m)); w.location, w.rotation_euler = at, rot; w.hide_render = True; return w

# ---- The instrument. The bills run along x between two rails; the light and the stops stand over them. ----
def bed(ob, me, x0=-9, x1=9):
    box((x1 - x0, 4.6, .5), ((x0 + x1) / 2, 0, -.262), ob, .03)
    for s in (-1, 1):
        box((x1 - x0, .16, .13), ((x0 + x1) / 2, s * 1.62, .055), me, .018)
        box((x1 - x0, .012, .02), ((x0 + x1) / 2, s * 2.08, -.008), me, .003) # an inlaid line
def bridge(ob, me, x, wide=.62, low=.42, high=1.25):
    box((wide, 4.6, high - low), (x, 0, (low + high) / 2), ob, .045, 7)
    for q in (-1, 1): box((.022, 4.62, .022), (x + q * (wide / 2 - .055), 0, low + .004), me, .005)
    for s in (-1, 1): box((wide * .8, .3, low + .3), (x, s * 2.0, low / 2 - .12), me, .03)
def stops(steel, x, down, n=11, wide=.225, low=.42):
    """down(i): how far stop i has come down, 1 touches the bill."""
    for i in range(n):
        y = (i - (n - 1) / 2) * (wide + .022); z = .012 + (1 - down(i)) * .34; box((.17, wide, .9), (x, y, z + .45), steel, .016, 4); box((.05, wide * .62, .03), (x - .092, y, z + .115), steel, .006, 3)
def blade(x, col=TEAL, power=26, length=3.05, low=.42):
    """The line of light: the lit slot itself, its light on the paper, and a little of it in the air."""
    s = box((.014, length, .012), (x, 0, low - .006), glow(col, 1.6, "slot"), 0); l = lamp((x, 0, low - .02), (x, 0, 0), (.010, length), power, col, 14)
    return s, l

# ---- Shots. Each sets its whole scene; t is its own time in seconds. ----
def s_open(t=1.75):
    """Out of black, the first lines of the signature are cut: silver, one after the other."""
    s_engrave(t, 3, True)
def s_read(t=0):
    """A match cut: at the start the amount lies where the shot before left it (look/read.jpg). The bill slides under a blade of light, line by line, and the stops come down on it one by one."""
    reset((.0008, .0014, .0022)); ob, me = obsidian(), metal(); steel = metal((.62, .64, .66), (60, 60, 1), (.12, .25), .06); bed(ob, me); bridge(ob, me, .06, .5, .62, 1.5); blade(.06, (.0, .80, .60), .80, low=.62); lamp((.06, 0, .58), (.06, 0, 0), (.02, 3), .45, (.0, .80, .62), 110)
    b = sheet(paper("bill"), ((.50, .0, .012), (0, 0, -math.pi / 2)), lambda u, v: .010 * np.sin(v * 5 + u * 2) + .012); go = lambda t: (.50 + .17 * t, 0, .012); moving(t, (b, go))
    stops(steel, 1.62, lambda i: float(rise((t - .10 - (6 - i) * .30) / .42)), 7, .40, .62); box((.62, 4.6, .8), (1.75, 0, 1.1), ob, .045, 7)
    lamp((-3.0, -3.4, 2.6), (0, -.3, 0), (.5, 3), 270, (1., .82, .60)); lamp((4.6, 2.5, 1.0), (1.5, 0, .3), (.2, 5), 55, COOL); soft((-4.5, -1.5, 1.5), (1.6, 0, .6), (2, 5), 3.4, COOL, 1.5); lamp((.5, 5, .8), (.8, 0, .2), (5, .15), 16, COOL); lamp((-2.4, 1.6, 2.2), (1.5, 0, .3), (.16, 3), 60, COOL); k = t; camera((-1.62 - .03 * k, -1.02 - .02 * k, .54 + .012 * k), (.55, -.27 - .055 * k, .13), 64, 8.5, (.35, -.42, .02))
def moving(t, *what):
    """Set things at their place at time t, and let the shutter see where they come from and go to. Each is (thing, place(t) -> (x, y, z[, turn x, turn y, turn z]))."""
    sc = bpy.context.scene; sc.render.use_motion_blur = True; sc.render.motion_blur_shutter = .5
    for o, place in what:
        for f in (0, 1, 2):
            q = place(t + (f - 1) / FPS); o.location = q[:3]; o.keyframe_insert("location", frame=f)
            if len(q) > 3: o.rotation_euler = q[3:]; o.keyframe_insert("rotation_euler", frame=f)
    sc.frame_set(1)
CUTS = {}
def baked(key, make, mat):
    """A thing whose cuts are slow to compute: worked out once, then the same shape for every frame."""
    if key not in CUTS: o = make(); bpy.context.view_layer.update(); m = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); CUTS[key] = ([tuple(v.co) for v in m.vertices], [tuple(q.vertices) for q in m.polygons], tuple(o.location)); D.objects.remove(o)
    v, f, at = CUTS[key]; m = D.meshes.new(key); m.from_pydata(v, [], f); m.materials.append(mat); o = link(D.objects.new(key, m)); o.location = at; return o
def gate(key, gx, size, z, steel, words):
    """A steel gate with words cut right through it: (text, width, y, z)."""
    def make():
        g = box((.10, *size), (gx, 0, z), steel, .014, 5); g.modifiers["b"].harden_normals = False
        for i, (text, wide, y, at) in enumerate(words): c = word(text, .4, (gx, y, at), (math.pi / 2, 0, -math.pi / 2), .2); k = wide / c.dimensions.x; c.scale = (k, k, 1); m = g.modifiers.new(f"cut{i}", "BOOLEAN"); m.object = c; m.operation = "DIFFERENCE"; m.solver = "EXACT"
        return g
    return baked(key, make, steel)
def plate_card(name, w, h, r, thick):
    """A payment card with round corners, its picture on its face."""
    a = np.linspace(0, math.pi / 2, 17); ring = [((w / 2 - r) * sx + r * math.cos(x + o), (h / 2 - r) * sy + r * math.sin(x + o)) for sx, sy, o in ((1, 1, 0), (-1, 1, math.pi / 2), (-1, -1, math.pi), (1, -1, 1.5 * math.pi)) for x in a]
    m, t, b = nodes(name); uv = add(t, "ShaderNodeUVMap", uv_map="UVMap"); p = picture(t, name, uv=uv.outputs[0]); t.links.new(p.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .30; b.inputs["Emission Strength"].default_value = .10; t.links.new(p.outputs[0], b.inputs["Emission Color"])
    M = D.meshes.new(name); M.from_pydata([(x, y, 0) for x, y in ring], [], [list(range(len(ring)))]); l = M.uv_layers.new(name="UVMap")
    for i, q in enumerate(M.loops): l.data[i].uv = (ring[q.vertex_index][0] / w + .5, ring[q.vertex_index][1] / h + .5)
    edge, _, e = nodes("card-edge"); e.inputs["Base Color"].default_value = (1, 1, 1, 1); e.inputs["Emission Color"].default_value = (.9, .96, 1, 1); e.inputs["Emission Strength"].default_value = .30; M.materials.append(m); M.materials.append(edge); c = link(D.objects.new(name, M)); s = c.modifiers.new("s", "SOLIDIFY"); s.thickness = thick; s.offset = -1; s.material_offset_rim = 1; v = c.modifiers.new("b", "BEVEL"); v.width = thick * .2; v.segments = 3; v.limit_method = "ANGLE"
    chip = box((w * .13, h * .165, .006), (-w * .365, h * .02, .001), metal((.80, .81, .82), (1, 1, 1), (.18, .28), .0, 3, "chip"), .0025, 3); chip.parent = c; gap = glow((0, 0, 0), 0, "gap")
    for q in (-1, 1): box((w * .13, .0022, .001), (-w * .365, h * .02 + q * h * .034, .0042), gap, 0).parent = c
    for q in (-1, 1): box((.0022, h * .165, .001), (-w * .365 + q * w * .024, h * .02, .0042), gap, 0).parent = c
    return c
def s_paid(t=1.35):
    """A small bill comes out by itself: the agent's own card lands on it, it is paid, it goes."""
    reset((.0010, .0014, .0020)); ob, me = obsidian(), metal(); steel = metal((.60, .615, .63), (1, 1, 90), (.16, .30), .10); bed(ob, me); gx = .62; on = float(rise((t - .86) / .12))
    gate("paid", gx, (3.02, 1.7), .962, steel, (("Paid.", .92, .52, .50),)); box((.01, 2.6, .8), (gx - .012, 0, .67), glow((.80, .92, 1.), .04 + 1.15 * on, "back"), 0)
    for q in (-1, 1): box((.34, .2, 2.6), (gx, q * 1.72, 1.0), ob, .03)
    leave = lambda t: -7.5 * max(0, t - 1.85) ** 2.2; come = lambda t: 1.9 * (1 - float(rise(t / .75))) ** 1.6
    b = sheet(paper("small"), ((0, 0, 0), (0, 0, -math.pi / 2)), lambda u, v: .010 * np.sin(v * 5 + u * 2) + .012); card = plate_card("agentcard", 1.34, .845, .050, .024)
    land = lambda t: 1 - (1 - float(np.clip((t - .30) / .62, 0, 1))) ** 3
    moving(t, (b, lambda t: (.86 + come(t) + leave(t), 0, .012, 0, 0, -math.pi / 2)), (card, lambda t: (-.27 + leave(t) - 1.25 * (1 - land(t)), .40 + 1.7 * (1 - land(t)), .066 + .62 * (1 - land(t)), 0, math.radians(14) * (1 - land(t)), -math.pi / 2 + math.radians(5 - 22 * (1 - land(t))))))
    lamp((1.2, 3.6, 1.0), (-.2, .3, 0), (.5, .5), 40, COOL); lamp((-2.4, 2.6, 1.7), (0, 0, .2), (.3, 2.4), 24, COOL); lamp((-2.2, -3.0, 2.2), (-.2, -.3, 0), (.6, 1.2), 105, WARM); lamp((-3.2, 0, 3.4), (gx, 0, .9), (.3, 5), 30, COOL); soft((-1.0, .6, 3.4), (-.2, .2, 0), (2.2, 1.6), .8, COOL, 1.6)
    k = t - 1.2; camera((-2.12 + .05 * k, .86 - .10 * k, 1.24), (.00, .06 - .02 * k, .10), 36, 4.0, (-.12, .2, .06))
def s_stop(t=1.6):
    """The account on the bill is not the account on file: the gate falls, only the wrong number turns red; then the word."""
    reset((.0010, .0011, .0016)); ob, me = obsidian(), metal(); steel = metal((.60, .615, .63), (1, 1, 90), (.16, .30), .10); bed(ob, me); gx, ny = .20, -.46; hit, word_ = .42, 2.35
    up = lambda t: 1.25 * (1 - min(1, (max(0, t) / hit)) ** 2.4) + (.030 * math.exp(-(t - hit) * 9) * abs(math.sin((t - hit) * 21)) if t > hit else 0); push = float(rise((t - hit + .03) / .05)); red = push * (1 - .75 * math.exp(-max(0, t - hit) * 5)); say = float(rise((t - word_) / .30))
    b = sheet(paper("trickred" if t > hit else "trick"), ((.98, .0, .012), (0, 0, -math.pi / 2)), lambda u, v: .012 + .045 * push * np.exp(-((v - .165) / .045) ** 2) * (.7 + .3 * np.sin(5 * u + 1)), (120, 260)); moving(t, (b, lambda t: (.98 - .9 * max(0, .30 - t) ** 1.5, 0, .012)))
    top = D.objects.new("gate", None); link(top); parts = [gate("stop", gx, (3.02, 1.9), .962, steel, (("3000", .86, ny, .36), ("Account on file", .80, .50, .30), ("Stopped.", 1.72, .06, 1.02)))]
    parts += [box((.01, 2.6, .56), (gx - .012, 0, .37), glow((.80, .92, 1.), 1.05, "back"), 0), box((.01, 2.6, .64), (gx - .012, 0, 1.03), glow((1., .030, .006), .004 + 1.5 * say, "alarm"), 0), box((.012, .92, .012), (gx - .056, ny, .100), glow((1., .04, .01), .001 + 6 * red, "slot"), 0)]
    for x in parts: x.parent = top
    moving(t, (top, lambda t: (0, 0, up(t))))
    for q in (-1, 1): box((.34, .2, 3.4), (gx, q * 1.72, 1.4), ob, .03)
    lamp((gx - .14, ny, .20), (gx - .22, ny, 0), (.02, .86), .001 + .8 * red, (1., .03, .008), 100); lamp((-2.2, 2.6, 1.5), (0, 0, .2), (.9, 2.8), 9, COOL); lamp((-2.2, -3.0, 2.0), (-.2, -.6, 0), (.5, 2), 34, WARM); lamp((-3.2, 0, 3.4), (gx, 0, .9), (.3, 5), 26, COOL)
    q = float(rise((t - word_ + .35) / 1.15)); k = t - 1.6; mix = lambda a, b: tuple(x + (y - x) * q for x, y in zip(a, b)); eye = lambda t: mix((-1.62 + .05 * k, -.98 + .05 * k, .66), (-2.52 + .05 * k, -.95 + .05 * k, .90)); camera(eye(t), mix((.10, -.17, .20), (.10, -.10, .55)), 36, 3.8, mix((-.02, -.46, .1), (gx - .05, 0, .8)))
CENTS = None
def rosette():
    """The border of a banknote plate, drawn for the picture's shape: one calm band of close lines, and a lighter one that crosses it at a shallow angle."""
    th = np.linspace(0, 2 * math.pi, 9000); out = []
    for n, amp, turn, wide in ((46, .085, .5, .36), (20, .085, .5 + math.pi, .30)):
        for i in range(n): u = i / (n - 1) - .5; r = 1 + amp * np.sin(6 * th + turn) + .025 * np.sin(12 * th + turn * 2) + u * wide * (1 + .30 * np.sin(6 * th + turn + 1.3)); out.append(np.stack([1.27 * r * np.cos(th), .80 * r * np.sin(th)], 1))
    return out
def s_split(t=2.1):
    """One cent changes after the signature. The plate that was signed no longer holds: it breaks, its colour goes out, and it says why."""
    global CENTS
    reset((.0010, .0014, .0022)); gw, ny = .0036, 2400; x0, x1, y0, y1 = -1.75, 1.75, -1.15, 1.15; px = .00088; left = .03; dy = .19; cap = .729 * 330 * px; wx = left + (560 + .349 * 330) * px; wy = dy; half = (.349 * 330 * px + .004, cap / 2 + .016) # the wheel sits where the next digit belongs
    crack = lambda y: wx + .185 + .10 * y + .040 * np.sin(y * 5.1 + .4) + .024 * np.abs(((y * 3.7 + .2) % 1) * 2 - 1) + .012 * np.abs(((y * 11.3) % 1) * 2 - 1)
    if CENTS is None:
        from PIL import Image; from scipy.ndimage import map_coordinates
        tree = cKDTree(np.concatenate(rosette())); im = {k: np.asarray(Image.open(os.path.join(A, k + ".png")).convert("L"), np.float32) / 255 for k in ("amount", "cent", "refused")}; read = lambda k, x, y, x_, y_, q: map_coordinates(im[k], [400 - (y - y_) / q, x_ + x / q], order=1, mode="constant"); CENTS = []
        for side in (0, 1):
            nx = (2600, 1000)[side]; v = np.linspace(y0, y1, ny); c = crack(v); u = np.linspace(0, 1, nx); X = (x0 + (c - x0) * u[:, None]) if side == 0 else (c + (x1 - c) * u[:, None]); Y = np.broadcast_to(v, X.shape); x, y = X.ravel(), Y.ravel(); e, _ = tree.query(np.stack([x, y], 1), distance_upper_bound=gw * 2.7, workers=-1); e = np.where(np.isfinite(e), e, 9.) / gw
            text = read("amount", x - left, y, 1200, dy, px); say, no = (read(k, x - left + .785, y, 0, h, .00083) for k, h in (("cent", -.115), ("refused", -.265))); hole = np.maximum(np.abs(x - wx) / half[0], np.abs(y - wy) / half[1]); z = -gw * np.clip(1 - e ** 1.15, 0, 1) + gw * .05 * np.exp(-((e - 1.22) / .2) ** 2); z = np.where(hole < 1, -.5, z - .005 * text); CENTS.append((x, y, e, z, text, say, no, hole))
    gone = max(0, t - .80); part = lambda t: 1 - math.exp(-max(0, t - .80) * 2.6); on = lambda since: float(rise((t - since) / .16))
    for side, (x, y, e, z, text, say, no, hole) in enumerate(CENTS):
        far = np.abs(x - crack(y)); live = 1 - rise((gone * 2.6 - far) / .35) * (gone > 0); wall = np.clip((1.1 - e) / .2, 0, 1); m, n, b = nodes(f"plate{side}"); at = add(n, "ShaderNodeAttribute", attribute_name="cut"); mx = add(n, "ShaderNodeMix", data_type="RGBA"); mx.inputs[6].default_value = (.105, .118, .138, 1); mx.inputs[7].default_value = (.80, .84, .88, 1); n.links.new(at.outputs["Fac"], mx.inputs[0]); n.links.new(mx.outputs[2], b.inputs["Base Color"]); b.inputs["Metallic"].default_value = 1
        nn, ro = grain(n, (1.2, 90, 1), 5, .28, .42); n.links.new(ro.outputs[0], b.inputs["Roughness"]); bu = add(n, "ShaderNodeBump", inp={"Strength": .14, "Distance": .002}); n.links.new(nn.outputs[0], bu.inputs["Height"]); n.links.new(bu.outputs[0], b.inputs["Normal"])
        o = mesh(f"plate{side}", np.stack([x, y, z], 1), grid(len(x) // ny, ny), m); o.data.attributes.new("cut", "FLOAT", "POINT").data.foreach_set("value", np.maximum(wall, text).astype(np.float32)); tone = wave(np.arctan2(y / .80, x / 1.27) / math.pi + .10); light = tone * (np.clip(1 - e, 0, 1) * .10 * live)[:, None] + np.array([.82, .90, .97]) * (text * .95 + say * .80 * on(.95))[:, None] + np.array([1., .030, .006]) * (no * 1.7 * on(1.25))[:, None]; shine(o, m, light * (hole > 1)[:, None], tone, wall * live * (text < .1))
        v = np.linspace(y0, y1, 1200); c = crack(v); rough = np.random.default_rng(3).normal(0, .0018, (1200, 9)); depth = np.linspace(0, -.16, 9); W = np.stack([np.repeat(c[:, None], 9, 1) + rough * (depth < 0), np.repeat(v[:, None], 9, 1), np.repeat(depth[None], 1200, 0)], -1).reshape(-1, 3); w = mesh("wall", W, grid(1200, 9), metal((.72, .75, .78), (20, 20, 4), (.25, .45), .3, 8, "broken")); w.parent = o
        s = 1 if side else -1; moving(t, (o, lambda t, s=s: (s * (.008 * (t > .78) + .034 * part(t)), -s * .020 * part(t), -.02 * part(t) * (s > 0), math.radians(-.8 * s) * part(t), math.radians(2.0 * s) * part(t), math.radians(-1.0 * s) * part(t))))
    box((5, 4, .1), (0, 0, -.62), obsidian(), 0); drum = rod(.215, half[0] * 1.9, (0, 0, 0), metal((.10, .11, .125), (1, 60, 60), (.25, .4), .06, 6, "drum"), .004); drum.data.transform(__import__("mathutils").Matrix.Rotation(math.pi / 2, 4, "Y")); white = glow((.82, .90, .97), .95, "digit")
    for i, ch in enumerate("01"):
        g = word(ch, .3, (0, 0, 0), (0, 0, 0), .012); g.hide_render = False; g.data.materials.append(white); f = cap * (1.013 if ch == "0" else 1 - .010) / g.dimensions.y; g.scale = (f, f, 1); g.parent = drum; a = math.radians(88 * i); g.location = (0, math.sin(a) * .2085, math.cos(a) * .2085); g.rotation_euler = (-a, 0, 0)
    moving(t, (drum, lambda t: (wx - .008 * (t > .78) - .034 * part(t), wy + .020 * part(t), -.2215, math.radians(88) * float(rise((t - .35) / .30)), 0, 0)))
    soft((2.4, 2.4, 3.8), (.6, .2, 0), (3.4, 2.8), 1.7, COOL, 1.6); soft((-3.4, 2.0, 3.2), (-.6, 0, 0), (1.8, 4), 1.7, COOL, 1.6); lamp((3.4, -1.0, .8), (.6, 0, 0), (.2, 3), 44, COOL); lamp((-3.2, -1.2, .8), (-.6, 0, 0), (.2, 3), 30, COOL); lamp((-.6, 3.0, .8), (0, 0, 0), (3, .2), 40, COOL)
    camera((.05 - .02 * t, -.52 + .03 * t, 2.98 - .09 * t), (.03 - .01 * t, -.015, 0), 40, 5.6, (.3, .1, 0), math.radians(-.6 + .3 * t))
def s_wait(t=2.6):
    """The machine opens: one payment, on dark glass, stands up and waits. A thin light goes over it."""
    reset((.0008, .0014, .0024)); ob, me = obsidian(), metal((.55, .58, .61)); bed(ob, me, -12, 12); ax = -math.pi / 2; w, h = 3.2, 2.0; stand = lambda t: float(1 - (1 - np.clip(t / 1.25, 0, 1)) ** 3); on = float(rise((t - .55) / .6))
    g, n, b = nodes("glass"); b.inputs["Base Color"].default_value = (.62, .72, .78, 1); b.inputs["Roughness"].default_value = .03; b.inputs["IOR"].default_value = 1.5; b.inputs["Transmission Weight"].default_value = 1
    hinge = D.objects.new("hinge", None); link(hinge); parts = [box((w, h, .14), (0, h / 2, 0), g, .035, 6), lit("glass", (.86, .94, 1.), .001 + 2.3 * on, (w, h), (0, h / 2, .0712), (0, 0, 0)), lit("glasstest", (1., .52, .12), .001 + 1.6 * on, (w, h), (0, h / 2, .0716), (0, 0, 0))]
    for x in parts: x.parent = hinge
    foot = Vector((0, 0, 1.12)) - Vector((math.cos(math.radians(76)), 0, math.sin(math.radians(76)))) * (h / 2); moving(t, (hinge, lambda t: (foot.x, 0, foot.z, math.radians(24 + 52 * stand(t)), 0, ax)))
    box((.24, 3.6, .10), (.02, 0, .08), me, .02); wide = 1.05 + 1.3 * float(rise(t / 1.1))
    for q in (-1, 1): box((3.4, 1.1, 1.9), (3.1, q * wide, .95), ob, .05, 7); box((3.42, .02, .02), (3.1, q * (wide - .55), 1.55), me, .004); q < 0 and box((3.3, .010, .010), (3.1, q * (wide - .555), .16), glow(COOL, 14, f"slot{q}"), 0)
    back = metal((.50, .52, .55), (90, 90, 1), (.22, .38), .10, 6, "back wall"); dim = metal((.10, .11, .125), (90, 90, 1), (.30, .45), .10, 6, "back wall, dark") # the works of the machine, in steel, behind the glass
    for i in range(9): y = (i - 4) * .52; box((.34, .40, 2.3), (2.05 + .10 * (i % 2), y, 1.15), dim if i < 4 else back, .03, 5); box((.03, .30, .05), (2.05 + .10 * (i % 2) - .175, y, .62 + .22 * ((i * 5) % 4)), me, .008, 3)
    lamp((.95, 0, 2.85), (2.05, 0, 1.0), (3.6, .25), 8 * on + 1, COOL); lamp((.7, -2.0, .35), (1.6, -.4, 1.0), (.2, 1.6), 4 * on, COOL)
    soft((-6.5, 3.0, 3.6), (0, .2, 1.1), (7, 8), 1.9, COOL, 2.0); s = soft((-5.2, 0, 3.6), (0, 0, 1.1), (.30, 7), 9, COOL, 1.4); turn = s.rotation_euler.copy(); moving(t, (s, lambda t: (-5.2, 7.4 - 10.5 * float(rise(((t - .95) if t < 2.5 else (t - 2.65)) / 1.3)), 3.6, turn.x, turn.y, turn.z + .30)))
    for x in D.objects:
        if x.name.startswith("lit"): x.visible_glossy = False; x.visible_transmission = False
    lamp((-1.6, 3.4, 3.2), (0, 0, 1.2), (.25, 3.4), 34, COOL); lamp((.8, -3.4, 2.4), (0, -1, 1.1), (.12, 3), 40, COOL); lamp((1.4, 0, 3.4), (0, 0, 1.6), (3.2, .10), 40, COOL); k = t - 2.6; camera((-4.5 + .07 * k, -1.35 + .13 * k, 1.52 - .02 * k), (0, -.02, 1.09), 46, 1.9, (0, 0, 1.1))
# The engraving. The plate is real relief: every groove is cut out of it, with its burr; the line under the point grows.
SR, G0, GW, GD = 4.2, .0, .0068, .0074 # the seal's radius here; a groove's half width and depth
def curves():
    d = json.load(open(os.path.join(A, "seal.json"))); th = np.linspace(0, 2 * math.pi, d["steps"] + 1); fine = np.linspace(0, 2 * math.pi, 60001); return [(np.interp(fine, th, r) * SR, fine) for r in d["lines"]]
INK = np.array([[int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)] for h in ("3a5bff", "8a35ee", "f436a6", "12c4b2")]) ** 2.2 # the wave on the site: blue, violet, pink, teal
def ink(x):
    """The colour of the signed wave at x, which counts colours and goes round."""
    x = np.asarray(x) % 4; i = np.floor(x).astype(int); f = (x - i)[..., None]; f = f * f * (3 - 2 * f); return INK[i % 4] * (1 - f) + INK[(i + 1) % 4] * f
def wave(x):
    """The four colours in their order, teal, blue, violet, pink, for x from 0 to 1 and back: one lightness all the way (OKLCH), so no pale patch between two of them."""
    x = np.abs((np.asarray(x, float) + 1) % 2 - 1); h = np.radians(np.interp(x, [0, .33, .66, 1], [185, 264, 302, 340])); c = np.interp(x, [0, .33, .66, 1], [.125, .20, .21, .21]); L = np.interp(x, [0, .66, 1], [.63, .63, .67]); a, b = c * np.cos(h), c * np.sin(h)
    l, m, s = (L + .3963377774 * a + .2158037573 * b) ** 3, (L - .1055613458 * a - .0638541728 * b) ** 3, (L - .0894841775 * a - 1.2914855480 * b) ** 3
    return np.clip(np.stack([4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.7076147010 * s], -1), .003, 1)
def rise(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)
def shine(o, m, tint, sheen=None, how=None):
    """Light inside the cuts of a plate, one colour a point: tint is what glows, sheen the colour that the cut's own steel throws back, as far as how says. Nothing is painted flat."""
    t = m.node_tree; b = t.nodes["Principled BSDF"]
    def points(name, rgb, al): o.data.color_attributes.new(name, "FLOAT_COLOR", "POINT").data.foreach_set("color", np.concatenate([rgb, al[:, None]], 1).astype(np.float32).ravel()); return add(t, "ShaderNodeAttribute", attribute_name=name)
    t.links.new(points("ink", tint, np.ones(len(tint))).outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1; m.cycles.emission_sampling = "NONE"
    if sheen is not None: n = points("sheen", sheen, how); q = b.inputs["Base Color"].links[0].from_socket; k = add(t, "ShaderNodeMix", data_type="RGBA"); t.links.new(n.outputs["Alpha"], k.inputs[0]); t.links.new(q, k.inputs[6]); t.links.new(n.outputs["Color"], k.inputs[7]); t.links.new(k.outputs[2], b.inputs["Base Color"])
def dark_room(p, a, t):
    """The opening: a low lens behind the point, looking along the line it has just cut, one light from the far side."""
    to = lambda along, side, z: Vector((p[0] + math.cos(a) * along - math.sin(a) * side, p[1] + math.sin(a) * along + math.cos(a) * side, z)); at = Vector((p[0], p[1], .05))
    soft(to(4.2, .6, 2.2), at, (4.6, 2.0), 3.6, COOL, 1.6); lamp(to(1.8, 2.6, .8), at, (.10, 2.4), 34, COOL); lamp(to(-2.0, -1.5, 1.7), at, (.5, 1.2), 20, COOL); lamp(to(-1.2, 1.9, .9), at, (.10, 2.2), 14, COOL); lamp(to(1.2, -1.9, .35), at, (.06, 1.6), 2.2, COOL)
    wake = float(rise(t / 1.1)); [setattr(x.data, "energy", x.data.energy * wake) for x in D.objects if x.type == "LIGHT"] # out of black
    for m in D.materials:
        if m.name.startswith("silk"): [setattr(n.inputs[1], "default_value", n.inputs[1].default_value * wake) for n in m.node_tree.nodes if n.type == "MATH" and n.operation == "MULTIPLY" and not n.inputs[1].is_linked]
    k = t - 1.75; camera(to(-1.22 - .06 * k, -.62 - .10 * k, .36 + .03 * k), to(.13, .06, .075), 50, 3.4, at)
NET = None
def s_engrave(t=1.7, me_i=21, first=False):
    """A steel point cuts the signature's lines, close enough to see the curl of metal."""
    reset((.0012, .0018, .0028)); cs = curves(); r0, th = cs[me_i]; T0 = 3.822; go = lambda s: np.interp(s, L, np.arange(len(L))); xy = np.stack([r0 * np.cos(th), r0 * np.sin(th)], 1); L = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]); base = np.interp(T0, th, L); now = base + .34 * (t - 1.7)
    k = int(go(now)); tip = xy[k]; way = lambda c, g: (lambda e: e / np.hypot(*e))(xy[c + g] - xy[c - g]); d = way(k, 220); mb = int(go(base)); mid = xy[mb]; a0 = math.atan2(*way(mb, 1500)[::-1]); nx, ny = 2900, 2300; X, Y = np.meshgrid(np.linspace(-2.0, 2.0, nx), np.linspace(-1.6, 1.6, ny), indexing="ij"); wx, wy = X + mid[0], Y + mid[1]
    pts = [np.stack([r * np.cos(a), r * np.sin(a)], 1) for i, (r, a) in enumerate(cs) if i < me_i]; P = np.concatenate(pts); keep = (abs(P[:, 0] - mid[0]) < 2.05) & (abs(P[:, 1] - mid[1]) < 1.65); q = np.stack([wx.ravel(), wy.ravel()], 1)
    sun = np.array([-math.sin(a0 - .5), math.cos(a0 - .5)]) # the wall that carries the light looks this way
    def cut(tree, w, dep): # a V with a round foot, and the metal it pushed up beside it
        e, i = tree.query(q, distance_upper_bound=w * 2.6, workers=-1); near = tree.data[np.minimum(i, tree.n - 1)]; side = np.where(np.isfinite(e), ((q - near) @ sun) / np.maximum(e, 1e-6), 0); e = np.where(np.isfinite(e), e, 9.) / w; return -dep * np.clip(1 - e ** 1.15, 0, 1) + dep * .05 * np.exp(-((e - 1.22) / .20) ** 2), np.clip((1.12 - e) / .22, 0, 1), e, side
    global NET # the lines that are there from the start are the same in every frame
    if NET is None or NET[0] != me_i: NET = (me_i, cut(cKDTree(P[keep]), GW * (1.35 if first else .82), GD * (1.1 if first else .8)))
    z, fresh, e1, s1 = NET[1]; own = xy[max(0, k - 9000):k + 1]; z2, f2, e2, s2 = cut(cKDTree(own), GW * (1.6 if first else 1.12), GD * (1.5 if first else 1.25)); on_top = (e2 < 1.3) & (z2 <= z); z = np.where(np.minimum(z, z2) < 0, np.minimum(z, z2), np.maximum(z, z2)); fresh = np.maximum(fresh * .8, f2)
    v = np.stack([X.ravel(), Y.ravel(), z], 1); m, n, b = nodes("plate"); at = add(n, "ShaderNodeAttribute", attribute_name="cut"); mx = add(n, "ShaderNodeMix", data_type="RGBA"); mx.inputs[6].default_value = (.085, .096, .112, 1) if first else (.27, .29, .32, 1); mx.inputs[7].default_value = (.88, .92, .96, 1) if first else (.62, .66, .70, 1); n.links.new(at.outputs["Fac"], mx.inputs[0]); n.links.new(mx.outputs[2], b.inputs["Base Color"]); b.inputs["Metallic"].default_value = 1
    no, ro = grain(n, (1.2, 90, 1), 5, .26, .40); mr = add(n, "ShaderNodeMix", data_type="FLOAT"); mr.inputs[3].default_value = .17; n.links.new(at.outputs["Fac"], mr.inputs[0]); n.links.new(ro.outputs[0], mr.inputs[2]); n.links.new(mr.outputs[0], b.inputs["Roughness"]); u = add(n, "ShaderNodeBump", inp={"Strength": .12, "Distance": .002}); n.links.new(no.outputs[0], u.inputs["Height"]); n.links.new(u.outputs[0], b.inputs["Normal"])
    o = mesh("plate", v, grid(nx, ny), m); o.data.attributes.new("cut", "FLOAT", "POINT").data.foreach_set("value", fresh.astype(np.float32)); p2 = tip - mid; a = math.atan2(d[1], d[0])
    if not first: # signed: the colour runs out from the point through every line that is already there
        gx, gy = X.ravel() - p2[0], Y.ravel() - p2[1]; far = np.hypot(gx, gy); along = X.ravel() * math.cos(a0) + Y.ravel() * math.sin(a0); across = -X.ravel() * math.sin(a0) + Y.ravel() * math.cos(a0); reach = .12 + 1.15 * max(0, t - .5) ** 1.35; lens = rise((gx * math.cos(a0 - 1.08) + gy * math.sin(a0 - 1.08)) / .8)
        live = np.maximum(rise((reach - far) / .45), on_top); tone = ink(1.35 + along * 1.6 + across * .55); sheen = tone / tone.max(1, keepdims=True); inside = rise((1.06 - np.minimum(e1, e2)) / .14)
        glow_ = np.clip(1 - np.where(on_top, e2, e1), 0, 1) ** .8 * live * (.10 + .30 * np.exp(-far / .5) + on_top * (-.10 + 4 * np.exp(-far / .07))) * (1 - .4 * lens); shine(o, m, tone * np.maximum(glow_, 0)[:, None], sheen, inside * live)
    # The graver: a square steel bar ground to a point, in a brushed holder, leaning back over the line it cuts.
    steel, dark = metal((.72, .74, .76), (90, 90, 1), (.10, .22), .06, 5, "tool"), metal((.10, .115, .13), (90, 90, 2), (.2, .34), .1, 5, "holder"); lean = math.radians(52); tool = D.objects.new("tool", None); link(tool); parts = []
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=.0, radius2=.075, depth=.30, location=(0, 0, .15), rotation=(0, 0, math.pi / 4)); parts.append(bpy.context.object); parts[-1].data.materials.append(steel); bv = parts[-1].modifiers.new("b", "BEVEL"); bv.width = .0035; bv.segments = 3
    parts += [box((.106, .106, .9), (0, 0, .745), steel, .008, 3), rod(.115, .16, (0, 0, .98), dark, .012), rod(.17, 3.2, (0, 0, 2.66), dark, .02), rod(.174, .03, (0, 0, 1.22), steel, .006), rod(.174, .012, (0, 0, 1.32), steel, .003)]
    for x in parts: x.parent = tool
    tool.location = (p2[0], p2[1], -GD * 1.1); tool.rotation_euler = (__import__("mathutils").Euler((0, 0, a + math.pi)).to_quaternion() @ __import__("mathutils").Euler((0, lean, 0)).to_quaternion()).to_euler()
    # The curl: a ribbon as wide as the groove that rolls up before the point, longer the further the point has come.
    long = .62 + .30 * (t - 1.7) + .0; N = 700; s = np.linspace(0, 1, N); turns = long / .62 * 2.35; ph = s * turns * 2 * math.pi; rad = (.112 - .062 * s) * (1 + .05 * np.sin(ph * .37 + 1) * s + .035 * np.sin(ph * 1.7)); cx, cz = -.0, .118; px = .003 + .012 * np.clip(s * long / .62 / .05, 0, 1) + cx + rad * np.sin(ph); pz = cz - rad * np.cos(ph) + .0; side = .035 * s * turns; el = s * long / .62; wd = .0155 * (.30 + .70 * np.clip(el / .045, 0, 1) ** .8) * (1 - .75 * np.clip((s - .80) / .20, 0, 1) ** 2) * (1 + .025 * np.sin(el * 40) + .02 * np.sin(el * 97))
    root = np.clip(1 - el / .036, 0, 1) ** 1.6; px = px - .017 * root; pz = pz - .010 * root; wd = wd * (1 - .72 * root) # its first bit still lies in the cut, thin, against the steel
    rows = 5; e = np.linspace(-1, 1, rows); V = np.stack([np.repeat(px[:, None], rows, 1) + 0 * e, side[:, None] + wd[:, None] * e, pz[:, None] + .004 * (e ** 2) * 1.0 + .0], -1).reshape(-1, 3); ca, sa = math.cos(a), math.sin(a); R = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]]); V = V @ R.T + np.array([p2[0], p2[1], .001]); cu = metal((.86, .89, .92), (30, 30, 30), (.10, .24), .05, 4, "curl"); c = mesh("curl", V, grid(N, rows), cu); so = c.modifiers.new("s", "SOLIDIFY"); so.thickness = .0026; so.offset = 0
    if first: dark_room(p2, a, t)
    else: dim = 1 - .30 * rise((t - .5) / 2.2); look = Vector((p2[0], p2[1], .07)); ang = a0 - math.radians(62 - 5 * (t - 1.7)); b0 = a0 - math.radians(62); far = lambda q, o=0: (-math.cos(b0 + o) * q, -math.sin(b0 + o) * q); soft((*far(5, .25), 2.7), (0, 0, 0), (8, 4.4), .42 * dim, COOL, 1.5); lamp((1.6, 2.8, 1.6), (0, 0, 0), (.9, 3.2), 60 * dim, COOL); lamp((-2.4, 1.2, .7), (0, 0, 0), (.12, 2.6), 3, COOL); lamp((-.6, -1.6, 2.2), (0, 0, 0), (1.8, .4), 26 * dim, COOL); lamp((2.2, -1.2, .5), (0, 0, .05), (.1, 1.6), 6, COOL)
    if not first: camera(look + Vector((math.cos(ang) * 1.05, math.sin(ang) * 1.05, .52)), look + Vector((0, 0, .02)), 60, 5.0, look)
    sc = bpy.context.scene; sc.render.use_motion_blur = True; sc.render.motion_blur_shutter = .5; go2 = Vector((*d, 0)) * (.34 / FPS) # the lens and the tool travel with the point, so the plate blurs
    for x in (sc.camera, tool, c):
        at0 = x.location.copy()
        for f, k2 in ((0, -1), (2, 1)): x.location = at0 + go2 * k2; x.keyframe_insert("location", frame=f)
    sc.frame_set(1)
def feather(size, at):
    """The mark as an engraver draws it: five lines side by side along every stroke; at the quill's end they run on, and open."""
    paths, when = [], []; ar = lambda cx, cy, r, a0, a1: [(cx + r * math.cos(x), cy + r * math.sin(x)) for x in np.linspace(math.radians(a0), math.radians(a1), 60)] # src/ui/icons.ts, feather, as points
    vane = [*ar(12.67, 17, 2, 90, 45), *ar(16, 8, 6, 45, -135), *ar(7, 11.328, 2, -135, -180), *ar(6, 18, 1, 180, 90), (12.67, 19)]; strokes = [(vane, 1, .56, .98), ([(9, 15), (17.5, 15)], 0, .62, .88), ([(13.5, 10.5), (20.2, 10.5)], 0, .72, .98), ([(16, 8), (2, 22)], 2, .70, 0)] # and when each is cut
    k = size / 24
    for pts, kind, w0, w1 in strokes:
        p = np.array(pts, float); seg = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]); u = np.linspace(0, seg[-1], 5000); p = np.stack([np.interp(u, seg, p[:, i]) for i in (0, 1)], 1)
        if kind == 2: # past the quill: a long turn downward, then the seal's own slow waves
            m = 5000; w = np.linspace(0, 1, m); ang = math.radians(135) - math.radians(38) * np.clip(w / .55, 0, 1) ** 1.4; step = 17 / m; q = p[-1] + np.stack([np.cumsum(np.cos(ang)) * step, np.cumsum(np.sin(ang)) * step], 1); run = np.concatenate([np.zeros(len(p)), w]); p = np.concatenate([p, q])
        else: run = np.zeros(len(p))
        g = np.gradient(p, axis=0); g /= np.hypot(*g.T)[:, None] + 1e-9; n = np.stack([-g[:, 1], g[:, 0]], 1)
        if kind == 1: pad = 60; n = np.stack([np.convolve(np.concatenate([n[-pad:, i], n[:, i], n[:pad, i]]), np.ones(61) / 61, "same")[pad:-pad] for i in (0, 1)], 1)
        for j in range(-2, 3): o = j * .30 * (1 + 9 * run ** 1.8) + .5 * run * np.sin(run * 9 + j * .45); l = p + n * np.asarray(o)[:, None]; paths.append(np.stack([(l[:, 0] - 12) * k + at[0], -(l[:, 1] - 12) * k + at[1]], 1)); f = np.linspace(0, 1, len(l)); when.append(w0 + (w1 - w0) * (f if kind != 2 else np.where(f < .5, f * .5, .25 + (f - .5) * 1.5)) + .012 * (j + 2))
    return paths, when
QUILL = None
def s_end(t=4.2):
    """The same lines, still lit by the signature, run together: they are the feather."""
    global QUILL
    reset((.0008, .0012, .0020)); w, h, gw = 3.56, 2.0025, .0074; nx, ny = 2600, 1500; X, Y = np.meshgrid(np.linspace(-2.2, 2.2, nx), np.linspace(-1.3, 1.3, ny), indexing="ij")
    if QUILL is None: ps, wh = feather(1.56, (1.06, .19)); P = np.concatenate(ps); WH = np.concatenate(wh); q = np.stack([X.ravel(), Y.ravel()], 1); QUILL = [(lambda e, i: (np.where(np.isfinite(e), e, 9.) / gw, WHk[np.minimum(i, len(WHk) - 1)]))(*cKDTree(Pk).query(q, distance_upper_bound=.03, workers=-1)) for Pk, WHk in ((np.concatenate(ps[a:b]), np.concatenate(wh[a:b])) for a, b in ((0, 5), (5, 10), (10, 15), (15, 20)))]
    now = .35 + .73 * float(np.clip(t / 2.0, 0, 1)) ** .9; z = np.zeros(X.size); near = np.full(X.size, 9.); glow_, tone = np.zeros(X.size), np.zeros((X.size, 3))
    tint = wave(np.clip(((X.ravel() - 1.06 + Y.ravel() - .19) / 1.414 + 1.02) / 1.72, 0, 1))
    for e, wh in QUILL:
        e = np.where(wh < now, e, 9.); zz = -gw * np.clip(1 - e ** 1.15, 0, 1) + gw * .05 * np.exp(-((e - 1.22) / .2) ** 2); z = np.where(np.minimum(z, zz) < 0, np.minimum(z, zz), np.maximum(z, zz)); win = e < near; near = np.minimum(near, e); c = tint; tone = np.where(win[:, None], c, tone); glow_ = np.where(win, np.clip(1 - e, 0, 1) ** .8 * (.30 + 5 * np.exp(-(now - wh) / .012) * (now < 1.07)), glow_)
    wall = np.clip((1.1 - near) / .2, 0, 1); m, n, b = nodes("plate"); at = add(n, "ShaderNodeAttribute", attribute_name="cut"); mx = add(n, "ShaderNodeMix", data_type="RGBA"); mx.inputs[6].default_value = (.060, .068, .080, 1); mx.inputs[7].default_value = (.86, .90, .94, 1); n.links.new(at.outputs["Fac"], mx.inputs[0]); n.links.new(mx.outputs[2], b.inputs["Base Color"]); b.inputs["Metallic"].default_value = 1
    no, ro = grain(n, (1.2, 90, 1), 5, .30, .44); mr = add(n, "ShaderNodeMix", data_type="FLOAT"); mr.inputs[3].default_value = .20; n.links.new(at.outputs["Fac"], mr.inputs[0]); n.links.new(ro.outputs[0], mr.inputs[2]); n.links.new(mr.outputs[0], b.inputs["Roughness"]); u = add(n, "ShaderNodeBump", inp={"Strength": .10, "Distance": .002}); n.links.new(no.outputs[0], u.inputs["Height"]); n.links.new(u.outputs[0], b.inputs["Normal"])
    o = mesh("plate", np.stack([X.ravel(), Y.ravel(), z], 1), grid(nx, ny), m); o.data.attributes.new("cut", "FLOAT", "POINT").data.foreach_set("value", wall.astype(np.float32)); shine(o, m, tone * glow_[:, None], tone * 1.15, wall * .94)
    for i, (name, col, power, since) in enumerate((("endtext", (.88, .93, .97), .80, 1.5), ("endsite", (.88, .93, .97), .80, 2.2), ("endtest", (1., .56, .16), .72, 2.2))):
        on = float(rise((t - since) / .5)); on > 0 and lit(name, col, power * on, (w, h), (0, 0, .002 + i * .0002), (0, 0, 0))
    soft((2.6, 2.2, 3.6), (.8, .2, 0), (3.2, 2.6), 1.6, COOL, 1.6); soft((-3.4 + .22 * t, 2.0, 3.2), (-.6, 0, 0), (1.6, 4), .9, COOL, 1.6); lamp((3.6, -.6 + .15 * t, .8), (.9, .1, 0), (.2, 3), 46, COOL); lamp((.4, 3.2, .7), (.9, 0, 0), (3, .2), 40, COOL)
    k = float(rise(t / 1.8)); far = .040 * max(0, 5 - t); camera((.50 * (1 - k), -.95 * (1 - k), 4.72 - 1.0 * (1 - k) - far), (.50 * (1 - k), -.05 * (1 - k), 0), 46, 4.0, (.4, .1, 0), 0) # straight above the words before they appear: their left edges are one line

def render(name, since):
    s = bpy.context.scene; s.render.filepath = os.path.join(OUT, name + ".png"); q = time.time(); bpy.ops.render.render(write_still=True); print(f"{name}: {time.time() - q:.1f} s, {time.time() - since:.1f} s with its scene, at {W}x{H}, {SPP} samples", flush=True)
if "--frames" in sys.argv: # a moving test: every frame's scene is made from its own time
    a, b = map(int, opt("frames", "0-0").split("-"))
    for shot in SHOTS:
        for f in range(a, b):
            if not os.path.exists(os.path.join(OUT, f"{shot}-{f:04d}.png")): q = time.time(); globals()["s_" + shot](f / FPS); render(f"{shot}-{f:04d}", q)
else:
    for shot in SHOTS: q = time.time(); globals()["s_" + shot](); render(shot, q)
