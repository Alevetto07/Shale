//! P2S nozzle clearance, end to end.
//!
//! Alessio measured four sides: 15° left (−X), 10° right (+X), 18° toward the
//! door (−Y) and 30° toward the back (+Y). A surface inside the side it rises
//! toward stays curved. The same surface on a tighter side is limited or the
//! job falls back to the planar baseline. The field-level checks live in
//! `shale-nonplanar`; this one runs the slicer, and skips when the vendored
//! engine or the P2S profile is not on the machine.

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

/// Box with a top that rises at `angle_deg` along `uphill` (`±1` on X or Y).
fn sloped_top(angle_deg: f32, uphill: [f32; 2]) -> TriangleMesh {
    let base = 16.0_f32;
    let span = 40.0_f32;
    let mut mesh = primitives::box_solid(span as f64, span as f64, base as f64);
    let tan = angle_deg.to_radians().tan();
    for vertex in &mut mesh.vertices {
        if vertex[2] < base * 0.5 {
            continue;
        }
        let along = vertex[0] * uphill[0] + vertex[1] * uphill[1];
        vertex[2] += (along + span * 0.5) * tan;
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
    assert!(
        !left_report.fallback_to_planar,
        "12° toward -X is inside the 15° left clearance: {:?}",
        left_report.fallback_reasons
    );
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
    assert!(
        !back_report.fallback_to_planar,
        "20° toward +Y is inside the 30° back clearance: {:?}",
        back_report.fallback_reasons
    );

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
