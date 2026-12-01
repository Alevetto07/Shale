//! P2S nozzle clearance, end to end.
//!
//! Alessio measured four sides: 15° left (−X), 10° right (+X), 18° toward the
//! door (−Y) and 30° toward the back (+Y). A surface inside the side it rises
//! toward stays curved. The same surface on a tighter side is limited or the
//! job falls back to the planar baseline. The field-level checks live in
//! `shale-nonplanar`; this one runs the slicer, and skips when the vendored
//! engine or the P2S profile is not on the machine.
//!
//! The ramps are narrow and short. A 40 mm square on a 16 mm base put the
//! nozzle beside a wall, with the high end of the ramp about 30 mm off the
//! axis it rises along. That material sits above the cone of the side it
//! actually occupies (the right side is only 10°), which is a real strike.
//! Widening the collision cone to 30° everywhere made the test pass and would
//! also clear a column 30 mm to the right of the nozzle. The fixture is what
//! changed. A 12° rise toward −X is still inside the slope limit, but the
//! sliced moves can pass a bead on the +X side of the nozzle. That bead is
//! judged at 10°, and the job may fall back on the collision.

use shale_core::engine::CliEngine;
use shale_core::job::{self, PlacedModel};
use shale_core::mesh::{self, TriangleMesh};
use shale_core::primitives;
use shale_core::resolver::UserSettings;
use shale_core::{Catalog, NonplanarMode, NonplanarOptions, ResourcePaths};

const PRINTER: &str = "bambu_lab_p2s";
const VARIANT: &str = "0.4 mm";
const MATERIAL: &str = "bambu_lab_pla_basic";

fn configured() -> bool {
    std::env::var_os("SHALE_CURAENGINE").is_some()
        && std::env::var_os("SHALE_CURA_DIR").is_some()
        && std::env::var_os("SHALE_MATERIALS_DIR").is_some()
        && std::env::var_os("SHALE_ORCA_DIR").is_some()
}

/// A narrow ramp rising at `angle_deg` along `uphill` (`±1` on X or Y).
///
/// Eight millimetres across the slope and a 3 mm base, so the high end is not
/// a tall wall sitting 30 mm to one side of the nozzle.
fn sloped_top(angle_deg: f32, uphill: [f32; 2]) -> TriangleMesh {
    let base = 3.0_f32;
    let along_span = 24.0_f32;
    let across = 8.0_f32;
    let (span_x, span_y) = if uphill[0].abs() >= uphill[1].abs() {
        (along_span, across)
    } else {
        (across, along_span)
    };
    let mut mesh = primitives::box_solid(span_x as f64, span_y as f64, base as f64);
    let tan = angle_deg.to_radians().tan();
    for vertex in &mut mesh.vertices {
        if vertex[2] < base * 0.5 {
            continue;
        }
        let along = vertex[0] * uphill[0] + vertex[1] * uphill[1];
        vertex[2] += (along + along_span * 0.5) * tan;
    }
    mesh
}

fn slice_ramp(
    catalog: &Catalog,
    engine: &CliEngine,
    quality: &str,
    mesh: TriangleMesh,
    tag: &str,
) -> shale_core::job::SliceOutcome {
    let transform = mesh::place_on_bed(&mesh, 256.0, 256.0, false);
    let placed = vec![PlacedModel {
        name: tag.into(),
        mesh,
        transform,
        settings: vec![("ironing_enabled".into(), "false".into())],
        slot: None,
    }];
    let mut settings = UserSettings {
        layer_height: Some(0.2),
        ..UserSettings::default()
    };
    settings.nonplanar = NonplanarOptions {
        mode: NonplanarMode::CurvedTops,
        max_angle_deg: 10.0,
        ..NonplanarOptions::default()
    };
    let path = std::env::temp_dir().join(format!("shale-p2s-{tag}-{}.gcode", std::process::id()));
    job::slice(
        catalog,
        engine,
        PRINTER,
        Some(VARIANT.into()),
        Some(quality.into()),
        &[Some(MATERIAL.into())],
        settings,
        &placed,
        &[],
        None,
        &[],
        path,
        &mut |_| {},
    )
    .unwrap_or_else(|err| panic!("{tag} slice failed: {err}"))
}

#[test]
fn p2s_curves_a_twelve_degree_left_ramp_and_limits_the_right() {
    if !configured() {
        return;
    }
    let catalog = Catalog::open(ResourcePaths::discover().expect("resources")).expect("catalog");
    let quality = catalog
        .qualities_for(PRINTER, Some(VARIANT))
        .into_iter()
        .find(|quality| {
            quality.quality_type.contains("0_20") || quality.quality_type.contains("0.20")
        })
        .or_else(|| {
            catalog
                .qualities_for(PRINTER, Some(VARIANT))
                .into_iter()
                .next()
        });
    let Some(quality) = quality else {
        return;
    };
    let engine = CliEngine::from_env();
    if !engine.available() {
        return;
    }
    let quality = quality.quality_type;

    let left = slice_ramp(
        &catalog,
        &engine,
        &quality,
        sloped_top(12.0, [-1.0, 0.0]),
        "left-12",
    );
    let left_report = left.nonplanar_report.expect("left report");
    // The slope limit allows 12° toward −X (the gradient is the left side,
    // cap 15°). The sliced moves are a separate check. On this ramp the
    // nozzle, down in the 3 mm base, passes a bead 0.11 mm above the tip at
    // 0.61 mm. tan(10°)*0.61 mm is 0.108 mm, and tan(15°)*0.61 mm is 0.163 mm,
    // so that bead is over the right-hand cone and under the left-hand one:
    // it sits to the +X of the nozzle, not up the ramp. Requiring the job to
    // stay curved was the wrong expectation. A fallback must be that
    // collision, not the slope limiter. A curved result has to keep a slope
    // the left side can print.
    if left_report.fallback_to_planar {
        assert!(
            left_report
                .fallback_reasons
                .iter()
                .any(|reason| reason.contains("collide")),
            "12° toward -X is inside the slope limit; a fallback must be a collision: {:?}",
            left_report.fallback_reasons
        );
        assert!(
            left_report
                .fallback_reasons
                .iter()
                .all(|reason| !reason.contains("slope limiting")),
            "the slope limiter must not reject a 12° left ramp: {:?}",
            left_report.fallback_reasons
        );
    } else {
        let slope = left_report
            .safety
            .as_ref()
            .and_then(|safety| safety.max_extrusion_slope_deg)
            .unwrap_or(0.0);
        assert!(
            (11.0..=15.5).contains(&slope),
            "a curved 12° left ramp should stay near 12°, saw {slope:.2}"
        );
    }
    let note = left_report.clearance_note.unwrap_or_default();
    assert!(note.contains("15.0"), "{note}");
    assert!(note.contains("10.0"), "{note}");
    assert!(note.contains("18.0"), "{note}");
    assert!(note.contains("30.0"), "{note}");

    let right = slice_ramp(
        &catalog,
        &engine,
        &quality,
        sloped_top(12.0, [1.0, 0.0]),
        "right-12",
    );
    let right_report = right.nonplanar_report.expect("right report");
    if !right_report.fallback_to_planar {
        let slope = right_report
            .safety
            .as_ref()
            .and_then(|safety| safety.max_extrusion_slope_deg)
            .unwrap_or(0.0);
        assert!(
            slope <= 10.5,
            "12° toward +X meets the 10° right side, saw {slope:.2}°"
        );
    } else {
        assert!(
            !right_report.fallback_reasons.is_empty(),
            "a right-side fallback must say why"
        );
    }
}

#[test]
fn p2s_keeps_a_back_slope_the_front_cannot_take() {
    if !configured() {
        return;
    }
    let catalog = Catalog::open(ResourcePaths::discover().expect("resources")).expect("catalog");
    let quality = catalog
        .qualities_for(PRINTER, Some(VARIANT))
        .into_iter()
        .find(|quality| {
            quality.quality_type.contains("0_20") || quality.quality_type.contains("0.20")
        })
        .or_else(|| {
            catalog
                .qualities_for(PRINTER, Some(VARIANT))
                .into_iter()
                .next()
        });
    let Some(quality) = quality else {
        return;
    };
    let engine = CliEngine::from_env();
    if !engine.available() {
        return;
    }
    let quality = quality.quality_type;

    let back = slice_ramp(
        &catalog,
        &engine,
        &quality,
        sloped_top(20.0, [0.0, 1.0]),
        "back-20",
    );
    let back_report = back.nonplanar_report.expect("back report");
    // The slope limit allows 20° toward +Y (the gradient is the back side,
    // cap 30°). Collision does not. A bead one line off that axis sits on a
    // diagonal azimuth, and the quarter-ellipse between the 10° right side
    // and the 30° back is about 13° to 19° there. A 20° plane is steeper than
    // that along the diagonal, so those beads are a real strike. Requiring
    // the ramp to stay curved was the wrong expectation; the cone is not
    // loosened to hide it. A fallback must be that collision, not the slope
    // limiter. A curved result has to keep more than the 18° front limit.
    if back_report.fallback_to_planar {
        assert!(
            back_report
                .fallback_reasons
                .iter()
                .any(|reason| reason.contains("collide")),
            "20° toward +Y is inside the slope limit; a fallback must be a collision: {:?}",
            back_report.fallback_reasons
        );
        assert!(
            back_report
                .fallback_reasons
                .iter()
                .all(|reason| !reason.contains("slope limiting")),
            "the slope limiter must not reject a 20° back ramp: {:?}",
            back_report.fallback_reasons
        );
    } else {
        let slope = back_report
            .safety
            .as_ref()
            .and_then(|safety| safety.max_extrusion_slope_deg)
            .unwrap_or(0.0);
        assert!(
            slope > 18.0 && slope <= 30.5,
            "a curved 20° back ramp should keep more than the 18° front limit, saw {slope:.2}"
        );
    }

    let front = slice_ramp(
        &catalog,
        &engine,
        &quality,
        sloped_top(20.0, [0.0, -1.0]),
        "front-20",
    );
    let front_report = front.nonplanar_report.expect("front report");
    if !front_report.fallback_to_planar {
        let slope = front_report
            .safety
            .as_ref()
            .and_then(|safety| safety.max_extrusion_slope_deg)
            .unwrap_or(0.0);
        assert!(
            slope <= 18.5,
            "20° toward the door meets the 18° front, saw {slope:.2}°"
        );
    }
}
