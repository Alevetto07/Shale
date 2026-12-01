# Bambu toolhead envelopes

Each `bambu_*_head.json` file is a conservative swept envelope used for travel collision
checks. Fields marked in `needs_measurement` should be verified on a physical printer
before treating collisions as exact.

Set `calibrated` to `false` in a local copy only if you want Shale to skip collision
flattening entirely (not recommended for production prints).

`bambu_p2s_head.json` is the exception to the single 10° cap. Its
`clearance_deg` object is the clearance measured on the machine: 15° left (−X),
10° right (+X), 18° front/door (−Y) and 30° back (+Y). The radial body, sock
and duct numbers are a copy of the P1S and are listed in `needs_measurement`;
the slope limiter follows the four measured angles, from a gradient smoothed
over about 2 mm. Collision uses the azimuth from the nozzle to the material
and the same quarter-ellipse, and is never looser than that cone. The copied
duct does not stand in for it. The interpolation is a quarter-ellipse in
tan-space, documented in `src/clearance.rs`.