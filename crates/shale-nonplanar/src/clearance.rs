//! Per-side nozzle clearance, and the slope it allows in any direction.
//!
//! Bambu bed coordinates, confirmed against the machine profiles Shale slices
//! with. `printable_area` on every current Bambu profile, including the P2S,
//! starts at `0x0` and runs to `256x256` (or the smaller A1 mini plate). That
//! origin is the front-left corner of the bed: **+X points right** as you
//! stand at the door, **+Y points away from you into the machine**, and the
//! door itself is the **−Y** side. Shale's G-code comment calls the same frame
//! a front-left origin. Alessio's sides are therefore:
//!
//! | Side of the nozzle, from the front | Bed direction | P2S clearance |
//! | --- | --- | --- |
//! | Left | −X | 15° |
//! | Right | +X | 10° |
//! | Front, the door | −Y | 18° |
//! | Back | +Y | 30° |
//!
//! ## Which side meets the part
//!
//! A curved move climbs a surface. The material already printed, and the
//! surface still to come, is higher on the uphill side of the tip, so that is
//! the side of the nozzle that approaches the part.
//!
//! * A surface rising towards **+X** (height grows as X grows) meets the
//!   **right** side of the nozzle. The 10° limit applies.
//! * Rising towards **−X** meets the **left** side. The 15° limit applies.
//! * Rising towards **−Y** meets the **front**. 18°.
//! * Rising towards **+Y** meets the **back**. 30°.
//!
//! The uphill vector is the horizontal gradient `(∂z/∂x, ∂z/∂y)`. Its azimuth
//! `atan2(∂z/∂y, ∂z/∂x)` is 0° along +X, 90° along +Y, 180° along −X and 270°
//! along −Y.
//!
//! ## Interpolation
//!
//! The four measured angles are the opening of the clearance cone on the four
//! axes. A diagonal is not a linear blend of the degrees: the cone limits the
//! *slope* `tan β`, and opposite sides are not equal, so one ellipse centred
//! on the origin cannot represent them.
//!
//! Each quadrant is its own quarter-ellipse in that slope. Let `(ux, uy)` be
//! the uphill direction as a unit vector, and let `tx` and `ty` be the tangents
//! of the two cardinal clearances of the quadrant it falls in (right or left,
//! back or front). The steepest rise/run that stays inside both axial cones is
//!
//! ```text
//! tan β = 1 / hypot(ux / tx, uy / ty)
//! ```
//!
//! On an axis the other component is zero and `β` is the measured angle. In
//! between, `β` lies between the two cardinals and is closer to the tighter
//! one: a 45° slope in the right/back quadrant (10° and 30°) is allowed up to
//! about 13.4°, not the 20° a degree average would suggest. When all four
//! angles are equal the ellipse is a circle and `β` is that angle in every
//! direction, which is the symmetric cap the other printers already use.
//!
//! The slope cap is looked up from the gradient, the direction the surface
//! actually rises, smoothed over about [`SLOPE_GRADIENT_BASELINE_MM`] so a
//! single bead does not choose the side. A plane that rises only toward +Y is
//! a 30° back slope. A diagonal chord across that plane is a shallower path,
//! and it is not reclassified as a slope toward the tight right side. Grid
//! limits use `tan β(gradient)` times the distance to the neighbour.
//!
//! Collision is a different lookup. The azimuth is the direction from the
//! nozzle tip to the material sample, not the gradient under the nozzle, and
//! the same quarter-ellipse is applied to that azimuth. A column 30 mm to the
//! right of the nozzle is a right-side obstacle even when the surface under
//! the nozzle rises toward the back. The allowance is that side's cone. It is
//! not opened up to the steepest side, and the copied radial silhouette is
//! not a floor under it: the right side is 10°, and a duct copied from another
//! printer is looser than that.

use serde::{Deserialize, Serialize};

/// Clearance of the nozzle on the four machine axes, in degrees.
///
/// Missing sides are filled from the envelope's single
/// `default_max_clearance_angle_deg` before this value is built, so a printer
/// that has never been measured per side is four copies of that one angle.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct DirectionalClearance {
    /// −X. Left as seen from the front of the printer.
    pub left_deg: f64,
    /// +X. Right as seen from the front of the printer.
    pub right_deg: f64,
    /// −Y. The door side, towards the user.
    pub front_deg: f64,
    /// +Y. Away from the door, into the machine.
    pub back_deg: f64,
}

impl DirectionalClearance {
    /// The same limit in every direction. This is every printer except the P2S.
    pub fn symmetric(deg: f64) -> Self {
        Self {
            left_deg: deg,
            right_deg: deg,
            front_deg: deg,
            back_deg: deg,
        }
    }

    /// True when the four sides are the same angle, so the old scalar cap applies.
    pub fn is_symmetric(&self) -> bool {
        let angle = self.left_deg;
        (self.right_deg - angle).abs() < 1e-9
            && (self.front_deg - angle).abs() < 1e-9
            && (self.back_deg - angle).abs() < 1e-9
    }

    /// Scale every side by `scale`. Used when the user asks for a stricter cap
    /// than the measured nozzle: 10° keeps the measurement, 5° halves it.
    pub fn scaled(self, scale: f64) -> Self {
        Self {
            left_deg: self.left_deg * scale,
            right_deg: self.right_deg * scale,
            front_deg: self.front_deg * scale,
            back_deg: self.back_deg * scale,
        }
    }

    pub fn min_deg(&self) -> f64 {
        self.left_deg
            .min(self.right_deg)
            .min(self.front_deg)
            .min(self.back_deg)
    }

    pub fn max_deg(&self) -> f64 {
        self.left_deg
            .max(self.right_deg)
            .max(self.front_deg)
            .max(self.back_deg)
    }

    /// Smallest `tan` of the four sides.
    ///
    /// Block pruning uses this. A tile is skipped only when its tallest sample
    /// is under the tightest cone at the tile's nearest distance, so a sample
    /// the copied duct would clear can still be a strike on the right.
    pub fn min_tan(&self) -> f64 {
        self.left_deg
            .to_radians()
            .tan()
            .min(self.right_deg.to_radians().tan())
            .min(self.front_deg.to_radians().tan())
            .min(self.back_deg.to_radians().tan())
            .max(0.0)
    }

    /// `tan` of the steepest surface whose uphill direction is `(dx, dy)`.
    ///
    /// A zero vector has no uphill side; the tightest cardinal angle is
    /// returned so a caller that multiplies by a distance stays conservative.
    pub fn tan_cap(&self, dx: f64, dy: f64) -> f64 {
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-12 {
            return self.min_tan();
        }
        let ux = dx / len;
        let uy = dy / len;
        let tx = cardinal_tan(if ux >= 0.0 {
            self.right_deg
        } else {
            self.left_deg
        });
        let ty = cardinal_tan(if uy >= 0.0 {
            self.back_deg
        } else {
            self.front_deg
        });
        let denom = ((ux / tx).powi(2) + (uy / ty).powi(2)).sqrt();
        if denom < 1e-12 {
            return tx.max(ty);
        }
        1.0 / denom
    }

    /// Steepest allowed surface slope, in degrees, for uphill direction `(dx, dy)`.
    pub fn max_slope_deg(&self, dx: f64, dy: f64) -> f64 {
        self.tan_cap(dx, dy).atan().to_degrees()
    }

    /// The side the uphill vector points at, for messages.
    pub fn side_name(&self, dx: f64, dy: f64) -> &'static str {
        if dx.abs() >= dy.abs() {
            if dx >= 0.0 {
                "the right (+X)"
            } else {
                "the left (-X)"
            }
        } else if dy >= 0.0 {
            "the back (+Y)"
        } else {
            "the front, towards the door (-Y)"
        }
    }

    /// One line for a G-code header or a fallback reason.
    pub fn compact(&self) -> String {
        format!(
            "left {:.1}° / right {:.1}° / front {:.1}° / back {:.1}°",
            self.left_deg, self.right_deg, self.front_deg, self.back_deg
        )
    }
}

fn cardinal_tan(deg: f64) -> f64 {
    deg.to_radians().tan().max(1e-6)
}

/// Horizontal span of a slope-limit gradient, each side of the sample.
///
/// Long enough that one bead does not choose the side. Collision does not
/// use this; it uses the azimuth from the nozzle to the material.
pub const SLOPE_GRADIENT_BASELINE_MM: f64 = 2.0;

/// Cells to step for [`sampled_slope_gradient`]. One cell when the grid is
/// already coarser than the baseline.
pub fn slope_gradient_cells(step: f64) -> isize {
    ((SLOPE_GRADIENT_BASELINE_MM / step.max(1e-9)).round() as isize).clamp(1, 8)
}

/// Rise per run of `sample`, over about [`SLOPE_GRADIENT_BASELINE_MM`].
///
/// `sample(dx, dy)` is the height `dx` cells in X and `dy` cells in Y from
/// the point being measured. A missing long neighbour falls back to one
/// cell on that axis. The divisor is the real distance, so a two-cell step
/// is not read as twice the slope.
pub fn sampled_slope_gradient(
    step: f64,
    mut sample: impl FnMut(isize, isize) -> Option<f64>,
) -> (f64, f64) {
    let step = step.max(1e-9);
    let cells = slope_gradient_cells(step);
    let mut component = |n: isize, axis_x: bool| -> Option<f64> {
        let (dx, dy) = if axis_x { (n, 0) } else { (0, n) };
        let run = step * n as f64;
        match (sample(dx, dy), sample(-dx, -dy)) {
            (Some(a), Some(b)) => Some((a - b) / (2.0 * run)),
            (Some(a), None) => sample(0, 0).map(|z| (a - z) / run),
            (None, Some(b)) => sample(0, 0).map(|z| (z - b) / run),
            (None, None) => None,
        }
    };
    let axis = |n: isize, axis_x: bool, component: &mut dyn FnMut(isize, bool) -> Option<f64>| {
        match component(n, axis_x) {
            Some(gradient) => gradient,
            None if n > 1 => component(1, axis_x).unwrap_or(0.0),
            None => 0.0,
        }
    };
    (
        axis(cells, true, &mut component),
        axis(cells, false, &mut component),
    )
}

/// JSON object on a head envelope. Absent fields fall back to the envelope's
/// single default angle, so a profile can name only the sides that were measured.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct ClearanceDegrees {
    #[serde(default)]
    pub left: Option<f64>,
    #[serde(default)]
    pub right: Option<f64>,
    #[serde(default)]
    pub front: Option<f64>,
    #[serde(default)]
    pub back: Option<f64>,
}

impl ClearanceDegrees {
    pub fn resolve(self, fallback_deg: f64) -> DirectionalClearance {
        DirectionalClearance {
            left_deg: self.left.unwrap_or(fallback_deg),
            right_deg: self.right.unwrap_or(fallback_deg),
            front_deg: self.front.unwrap_or(fallback_deg),
            back_deg: self.back.unwrap_or(fallback_deg),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p2s() -> DirectionalClearance {
        DirectionalClearance {
            left_deg: 15.0,
            right_deg: 10.0,
            front_deg: 18.0,
            back_deg: 30.0,
        }
    }

    #[test]
    fn cardinal_directions_are_the_measured_sides() {
        let clearance = p2s();
        // Rising towards +X meets the right side of the nozzle.
        assert!((clearance.max_slope_deg(1.0, 0.0) - 10.0).abs() < 1e-9);
        // Rising towards -X meets the left side.
        assert!((clearance.max_slope_deg(-2.0, 0.0) - 15.0).abs() < 1e-9);
        // Door side is -Y, back is +Y. See the module docs for the bed frame.
        assert!((clearance.max_slope_deg(0.0, -1.0) - 18.0).abs() < 1e-9);
        assert!((clearance.max_slope_deg(0.0, 4.0) - 30.0).abs() < 1e-9);
    }

    #[test]
    fn a_bead_ridge_does_not_steer_the_slope_gradient() {
        // A plane rising at 0.2 toward +X, with one bead sitting on the -X
        // neighbour. One cell would point at the bead. Two cells read the plane.
        let z = |dx: isize| match dx {
            -2 => -0.4,
            -1 => 0.5,
            0 => 0.0,
            1 => 0.2,
            2 => 0.4,
            _ => 0.2 * dx as f64,
        };
        assert_eq!(slope_gradient_cells(1.0), 2);
        assert_eq!(slope_gradient_cells(3.0), 1);
        let (gx, gy) = sampled_slope_gradient(1.0, |dx, dy| Some(z(dx) + 0.05 * dy as f64));
        assert!((gx - 0.2).abs() < 1e-12, "{gx}");
        assert!((gy - 0.05).abs() < 1e-12, "{gy}");
    }

    #[test]
    fn a_zero_gradient_uses_the_tightest_side() {
        let clearance = p2s();
        assert!((clearance.tan_cap(0.0, 0.0) - 10.0_f64.to_radians().tan()).abs() < 1e-12);
    }

    #[test]
    fn diagonals_follow_the_quarter_ellipse() {
        let clearance = p2s();
        // 45° in the right/back quadrant: ux = uy = 1/√2, tx = tan 10°, ty = tan 30°.
        let ux = std::f64::consts::FRAC_1_SQRT_2;
        let tx = 10.0_f64.to_radians().tan();
        let ty = 30.0_f64.to_radians().tan();
        let expected = (1.0 / ((ux / tx).hypot(ux / ty))).atan().to_degrees();
        let got = clearance.max_slope_deg(1.0, 1.0);
        assert!((got - expected).abs() < 1e-9, "{got} vs {expected}");
        // Between the two cardinals, and closer to the tighter (10°) side than
        // a straight average of the degrees (20°) would be.
        assert!(got > 10.0 && got < 30.0, "{got}");
        assert!(got < 16.0, "ellipse should hug the 10° side, got {got}");

        // Left/front quadrant, 15° and 18°, should land between them.
        let left_front = clearance.max_slope_deg(-1.0, -1.0);
        assert!(left_front > 15.0 && left_front < 18.0, "{left_front}");
    }

    #[test]
    fn a_symmetric_profile_is_a_circle() {
        let clearance = DirectionalClearance::symmetric(10.0);
        assert!(clearance.is_symmetric());
        for (dx, dy) in [
            (1.0, 0.0),
            (-1.0, 0.2),
            (0.3, -1.0),
            (1.0, 1.0),
            (-2.0, 3.0),
        ] {
            let got = clearance.max_slope_deg(dx, dy);
            assert!((got - 10.0).abs() < 1e-9, "({dx}, {dy}) -> {got}");
        }
    }

    #[test]
    fn scaling_keeps_the_shape_and_the_axes() {
        let scaled = p2s().scaled(0.5);
        assert!((scaled.right_deg - 5.0).abs() < 1e-12);
        assert!((scaled.left_deg - 7.5).abs() < 1e-12);
        assert!((scaled.front_deg - 9.0).abs() < 1e-12);
        assert!((scaled.back_deg - 15.0).abs() < 1e-12);
        assert!(!scaled.is_symmetric());
    }

    #[test]
    fn side_names_follow_the_dominant_axis() {
        let clearance = p2s();
        assert_eq!(clearance.side_name(1.0, 0.2), "the right (+X)");
        assert_eq!(clearance.side_name(-1.0, 0.2), "the left (-X)");
        assert_eq!(clearance.side_name(0.1, 1.0), "the back (+Y)");
        assert_eq!(
            clearance.side_name(0.1, -1.0),
            "the front, towards the door (-Y)"
        );
    }

    #[test]
    fn absent_json_sides_fall_back_to_the_single_angle() {
        let parsed: ClearanceDegrees =
            serde_json::from_str(r#"{"left": 15.0, "right": 10.0}"#).expect("json");
        let clearance = parsed.resolve(10.0);
        assert!((clearance.left_deg - 15.0).abs() < 1e-12);
        assert!((clearance.right_deg - 10.0).abs() < 1e-12);
        assert!((clearance.front_deg - 10.0).abs() < 1e-12);
        assert!((clearance.back_deg - 10.0).abs() < 1e-12);
    }
}
