import { StarterTemplate } from '../types/cad';

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'nema23-mount',
    nameId: 'Dudukan Motor CNC NEMA-23',
    nameEn: 'CNC NEMA-23 Motor Mount',
    category: 'CNC & Robotics',
    recommendedMaterialId: 'al-6061',
    code: `import cadquery as cq

# Parametric CNC NEMA-23 L-Bracket Motor Mount
plate_width = 76.0   # min=55, max=130, step=1, unit=mm
plate_depth = 72.0   # min=50, max=120, step=1, unit=mm
wall_thick = 8.0     # min=4, max=18, step=0.5, unit=mm
vertical_h = 68.0    # min=45, max=120, step=1, unit=mm
pilot_dia = 38.2     # min=20, max=52, step=0.2, unit=mm
bolt_span = 47.14    # min=30, max=70, step=0.5, unit=mm
bolt_dia = 5.5       # min=3, max=10, step=0.5, unit=mm
rib_thick = 6.0      # min=3, max=14, step=0.5, unit=mm

# Horizontal mounting base
base = (
    cq.Workplane("XY")
    .box(plate_width, plate_depth, wall_thick, centered=(True, True, False))
    .faces(">Z")
    .workplane()
    .rarray(plate_width - 18.0, plate_depth - 20.0, 2, 2)
    .cboreHole(6.5, 11.0, 3.2)
)

# Vertical motor face plate
motor_wall = (
    cq.Workplane("XY")
    .center(0, -plate_depth / 2.0 + wall_thick / 2.0)
    .box(plate_width, wall_thick, vertical_h, centered=(True, True, False))
)

# Combined body with NEMA-23 pilot bore and 4x bolt holes
result = base.union(motor_wall)

pilot_cut = (
    cq.Workplane("XZ")
    .center(0, vertical_h * 0.56)
    .circle(pilot_dia / 2.0)
    .extrude(plate_depth, both=True)
)
result = result.cut(pilot_cut)

# 4x NEMA-23 corner mounting bores
bolt_cut = (
    cq.Workplane("XZ")
    .center(0, vertical_h * 0.56)
    .rarray(bolt_span, bolt_span, 2, 2)
    .circle(bolt_dia / 2.0)
    .extrude(plate_depth, both=True)
)
result = result.cut(bolt_cut)

# Dual stiffening gusset ribs
rib_l = (
    cq.Workplane("XY")
    .center(-plate_width / 2.0 + rib_thick / 2.0 + 2.0, -4.0)
    .box(rib_thick, plate_depth * 0.65, vertical_h * 0.65, centered=(True, True, False))
)
rib_r = (
    cq.Workplane("XY")
    .center(plate_width / 2.0 - rib_thick / 2.0 - 2.0, -4.0)
    .box(rib_thick, plate_depth * 0.65, vertical_h * 0.65, centered=(True, True, False))
)
result = result.union(rib_l).union(rib_r)
`,
  },
  {
    id: 'planetary-carrier',
    nameId: 'Pembawa Roda Gigi Planetari',
    nameEn: 'Planetary Gear Carrier',
    category: 'Powertrain',
    recommendedMaterialId: 'ss-316l',
    code: `import cadquery as cq

# Parametric Planetary Gearbox Carrier Plate
outer_dia = 96.0     # min=60, max=160, step=2, unit=mm
plate_h = 12.0       # min=6, max=30, step=1, unit=mm
center_bore = 22.0   # min=10, max=44, step=1, unit=mm
planet_pcd = 58.0    # min=34, max=110, step=1, unit=mm
planet_count = 4     # min=3, max=6, step=1, unit=qty
pin_dia = 10.0       # min=5, max=18, step=0.5, unit=mm
pin_height = 24.0    # min=12, max=45, step=1, unit=mm
boss_h = 8.0         # min=4, max=20, step=1, unit=mm

# Main carrier disc + central bearing boss
carrier = (
    cq.Workplane("XY")
    .circle(outer_dia / 2.0)
    .extrude(plate_h)
    .faces(">Z")
    .workplane()
    .circle(center_bore / 2.0 + 10.0)
    .extrude(boss_h)
    .faces(">Z")
    .workplane()
    .hole(center_bore)
)

# Polar array of planet shaft pins
pins = (
    cq.Workplane("XY")
    .workplane(offset=plate_h)
    .polarArray(planet_pcd / 2.0, 0, 360, planet_count)
    .circle(pin_dia / 2.0)
    .extrude(pin_height)
)

# Polar lightening pockets between planet pins
pockets = (
    cq.Workplane("XY")
    .workplane(offset=plate_h - 6.0)
    .polarArray(planet_pcd / 2.0, 180.0 / planet_count, 360, planet_count)
    .circle(pin_dia * 0.72)
    .extrude(10.0)
)

result = carrier.union(pins).cut(pockets)
`,
  },
  {
    id: 'fin-heatsink',
    nameId: 'Heatsink Sirip Termal',
    nameEn: 'Extruded Fin Heatsink',
    category: 'Thermal & Additive',
    recommendedMaterialId: 'al-6061',
    code: `import cadquery as cq

# Parametric High-Surface Thermal Heatsink
length = 92.0        # min=50, max=160, step=2, unit=mm
width = 68.0         # min=40, max=120, step=2, unit=mm
base_thick = 7.0     # min=3, max=16, step=0.5, unit=mm
fin_height = 28.0    # min=10, max=60, step=1, unit=mm
fin_thick = 2.6      # min=1.4, max=6, step=0.2, unit=mm
fin_count = 9        # min=4, max=16, step=1, unit=qty
mount_hole = 4.5     # min=2.5, max=8, step=0.5, unit=mm

# Thermal contact baseplate
base = (
    cq.Workplane("XY")
    .box(length, width, base_thick, centered=(True, True, False))
)

# Parametric cooling fin array
pitch = (width - 14.0) / (fin_count - 1)
fins = (
    cq.Workplane("XY")
    .workplane(offset=base_thick)
    .rarray(1.0, pitch, 1, fin_count)
    .rect(length - 12.0, fin_thick)
    .extrude(fin_height)
)

# Corner M4 mounting bores
holes = (
    cq.Workplane("XY")
    .rarray(length - 10.0, width - 8.0, 2, 2)
    .circle(mount_hole / 2.0)
    .extrude(base_thick + 4.0)
)

result = base.union(fins).cut(holes)
`,
  },
  {
    id: 'gimbal-bracket',
    nameId: 'Braket Gimbal Ringan UAV',
    nameEn: 'Lightweight UAV Gimbal Bracket',
    category: 'Aerospace & 3D Print',
    recommendedMaterialId: 'petg-cf',
    code: `import cadquery as cq

# Parametric UAV Gimbal Suspension Bracket
arm_span = 88.0      # min=55, max=140, step=2, unit=mm
arm_width = 32.0     # min=20, max=55, step=1, unit=mm
thickness = 5.5      # min=3, max=12, step=0.5, unit=mm
tower_h = 46.0       # min=28, max=85, step=1, unit=mm
slot_len = 26.0      # min=12, max=48, step=1, unit=mm
slot_dia = 6.5       # min=3, max=12, step=0.5, unit=mm
bearing_od = 19.0    # min=10, max=32, step=0.5, unit=mm

# Base suspension bar with weight-saving slot
base = (
    cq.Workplane("XY")
    .box(arm_span, arm_width, thickness, centered=(True, True, False))
    .faces(">Z")
    .workplane()
    .slot2D(slot_len, slot_dia)
    .cutThruAll()
)

# Dual vertical gimbal uprights
ear_l = (
    cq.Workplane("XY")
    .center(-arm_span / 2.0 + thickness / 2.0, 0)
    .box(thickness, arm_width, tower_h, centered=(True, True, False))
)
ear_r = (
    cq.Workplane("XY")
    .center(arm_span / 2.0 - thickness / 2.0, 0)
    .box(thickness, arm_width, tower_h, centered=(True, True, False))
)

# Bearing bore axis across both uprights
bearing_cut = (
    cq.Workplane("YZ")
    .center(0, tower_h - arm_width * 0.48)
    .circle(bearing_od / 2.0)
    .extrude(arm_span + 10.0, both=True)
)

result = base.union(ear_l).union(ear_r).cut(bearing_cut)
`,
  },
];
