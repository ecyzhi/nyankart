"""Extract all illustrated UI components (and clean dynamic templates) from menu-sheet.png and hud-sheet.png."""

from collections import deque
from pathlib import Path
import html
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MENU_SHEET = ROOT / "assets" / "ui-sheets" / "menu-sheet.png"
HUD_SHEET = ROOT / "assets" / "ui-sheets" / "hud-sheet.png"
OUT_DIR = ROOT / "public" / "assets" / "ui"
GAME_UI_DIR = ROOT / "assets" / "ui"
PREVIEW_HTML = ROOT / "preview.html"

# Subset of extracted & derived PNGs directly wired into the live game (synced into Vite's publicDir assets/ui/).
WIRED_FILES = {
    "logo.png",
    "badge-room-blank.png",
    "btn-play.png",
    "btn-settings-wide.png",
    "btn-settings-icon.png",
    "btn-main-menu-icon.png",
    "btn-start-race.png",
    "input-join-code-blank.png",
    "pill-bgm-menu-blank.png",
    "pill-bgm-race-blank.png",
    "hud-lap-minimap-blank.png",
    "hud-speedometer-track.png",
    "hud-speedometer-fill.png",
    "hud-speedometer-paw.png",
    "hud-boost-track.png",
    "hud-boost-fill.png",
    "cat-grey.png",
    "cat-ginger.png",
    "cat-ragdoll.png",
    "cat-calico.png",
    "cat-tuxedo.png",
    "cat-snow.png",
    "icon-pause.png",
    "icon-reset.png",
    "icon-camera.png",
    "icon-paw.png",
    "countdown-3.png",
    "countdown-2.png",
    "countdown-1.png",
    "countdown-go.png",
    "rank-1st.png",
    "rank-2nd.png",
    "rank-3rd.png",
    "btn-left.png",
    "btn-right.png",
    "btn-brake.png",
    "btn-drift.png",
}


def dilate_mask(mask: np.ndarray, radius: int) -> np.ndarray:
    """Binary dilation with a square structuring element of given radius."""
    out = mask.copy()
    for _ in range(radius):
        padded = np.pad(out, 1, mode="constant", constant_values=False)
        out = (
            padded[:-2, :-2] | padded[:-2, 1:-1] | padded[:-2, 2:]
            | padded[1:-1, :-2] | padded[1:-1, 1:-1] | padded[1:-1, 2:]
            | padded[2:, :-2] | padded[2:, 1:-1] | padded[2:, 2:]
        )
    return out


def flood_fill(passable: np.ndarray, seeds: list[tuple[int, int]]) -> np.ndarray:
    """4-connected flood fill over boolean `passable` starting from valid seed points."""
    h, w = passable.shape
    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x, y in seeds:
        if 0 <= x < w and 0 <= y < h and passable[y, x] and not visited[y, x]:
            visited[y, x] = True
            q.append((x, y))
    while q:
        x, y = q.popleft()
        if x > 0 and passable[y, x - 1] and not visited[y, x - 1]:
            visited[y, x - 1] = True
            q.append((x - 1, y))
        if x + 1 < w and passable[y, x + 1] and not visited[y, x + 1]:
            visited[y, x + 1] = True
            q.append((x + 1, y))
        if y > 0 and passable[y - 1, x] and not visited[y - 1, x]:
            visited[y - 1, x] = True
            q.append((x, y - 1))
        if y + 1 < h and passable[y + 1, x] and not visited[y + 1, x]:
            visited[y + 1, x] = True
            q.append((x, y + 1))
    return visited


def connected_components(mask: np.ndarray) -> tuple[np.ndarray, list[int]]:
    """8-connected component labeling returning (labels, areas)."""
    h, w = mask.shape
    labels = np.zeros((h, w), dtype=np.int32)
    areas = [0]
    cur = 0
    for y in range(h):
        for x in range(w):
            if not mask[y, x] or labels[y, x] != 0:
                continue
            cur += 1
            area = 0
            q: deque[tuple[int, int]] = deque([(x, y)])
            labels[y, x] = cur
            while q:
                cx, cy = q.popleft()
                area += 1
                for ny in range(max(0, cy - 1), min(h, cy + 2)):
                    for nx in range(max(0, cx - 1), min(w, cx + 2)):
                        if mask[ny, nx] and labels[ny, nx] == 0:
                            labels[ny, nx] = cur
                            q.append((nx, ny))
            areas.append(area)
    return labels, areas


def border_seeds(w: int, h: int) -> list[tuple[int, int]]:
    seeds: list[tuple[int, int]] = []
    for x in range(w):
        seeds.append((x, 0))
        seeds.append((x, h - 1))
    for y in range(1, h - 1):
        seeds.append((0, y))
        seeds.append((w - 1, y))
    return seeds


def trim_rgba(rgba: np.ndarray, alpha_thresh: int = 3) -> Image.Image:
    """Zeroes negligible residual haze and trims excess transparent padding."""
    out = rgba.copy()
    out[out[..., 3] <= alpha_thresh, 3] = 0
    ys, xs = np.where(out[..., 3] > 0)
    if len(xs) == 0 or len(ys) == 0:
        raise RuntimeError("Trim produced an empty image!")
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    return Image.fromarray(out[y0:y1, x0:x1], mode="RGBA")


def extract_rgba_crop(
    img: Image.Image,
    box: tuple[int, int, int, int],
    *,
    alpha_thresh: int = 4,
    largest_only: bool = False,
    core_thresh: int = 18,
    keep_halo_px: int = 6,
) -> Image.Image:
    """Crops a transparent RGBA component directly, preserving original alpha & glows."""
    arr = np.array(img.crop(box).convert("RGBA"))
    if largest_only:
        labels, areas = connected_components(arr[..., 3] > core_thresh)
        if len(areas) <= 1:
            raise RuntimeError(f"No foreground component found in {box}")
        main_id = int(np.argmax(areas[1:])) + 1
        keep = dilate_mask(labels == main_id, keep_halo_px)
        arr[~keep, 3] = 0
    return trim_rgba(arr, alpha_thresh=alpha_thresh)


def extract_countdown_digit_rgba(
    img: Image.Image,
    box: tuple[int, int, int, int],
) -> Image.Image:
    """Extracts an isolated countdown numeral (3, 2, or 1) cleanly from the transparent sheet."""
    arr = np.array(img.crop(box).convert("RGBA"))
    labels, areas = connected_components(arr[..., 3] > 22)
    if len(areas) <= 1:
        raise RuntimeError(f"No digit component found in {box}")
    main_id = int(np.argmax(areas[1:])) + 1
    digit = labels == main_id
    keep = dilate_mask(digit, 2)
    other_cores = (labels != 0) & (labels != main_id)
    keep = keep & (~dilate_mask(other_cores, 1))
    arr[~keep, 3] = 0
    return trim_rgba(arr, alpha_thresh=4)


def extract_cat_portrait(
    img: Image.Image,
    box: tuple[int, int, int, int],
    *,
    tol: float = 42.0,
    extra_seeds: list[tuple[int, int]] | None = None,
) -> Image.Image:
    """Extracts an illustrated cat portrait cleanly from inside its opaque card window."""
    x0, y0, x1, y1 = box
    rgb = np.array(img.crop(box).convert("RGB"))
    h, w, _ = rgb.shape
    arr = rgb.astype(np.float32)

    samples = np.concatenate([
        arr[4:14, 4:14].reshape(-1, 3),
        arr[4:14, w - 14:w - 4].reshape(-1, 3),
    ], axis=0)
    bg_rgb = np.median(samples, axis=0).astype(np.float32)
    dist = np.linalg.norm(arr - bg_rgb.reshape(1, 1, 3), axis=2)

    passable = dist <= tol
    seeds = border_seeds(w, h) + [(6, 6), (w - 7, 6)]
    if extra_seeds:
        for sx, sy in extra_seeds:
            seeds.append((sx - x0, sy - y0))
    bg_mask = flood_fill(passable, seeds)

    labels, areas = connected_components(~bg_mask)
    if len(areas) > 1:
        main_id = int(np.argmax(areas[1:])) + 1
        for cid in range(1, len(areas)):
            if cid != main_id and areas[cid] < 500:
                bg_mask[labels == cid] = True

    alpha = np.where(bg_mask, 0.0, 1.0).astype(np.float32)
    rim = dilate_mask(bg_mask, 2) & (~bg_mask)
    soft = np.clip((dist - 14.0) / 60.0, 0.0, 1.0)
    alpha = np.where(rim, np.minimum(alpha, soft), alpha)

    out_rgb = arr.copy()
    semi = (alpha > 0.01) & (alpha < 0.995)
    if np.any(semi):
        a = np.maximum(alpha[semi, None], 0.25)
        out_rgb[semi] = np.clip(
            (arr[semi] - (1.0 - alpha[semi, None]) * bg_rgb.reshape(1, 3)) / a,
            0.0,
            255.0,
        )

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
    return trim_rgba(rgba, alpha_thresh=6)


# =============================================================================
# Clean Derived Templates & Icon Variants (built strictly from the sheet PNGs)
# =============================================================================

def col_profile(arr: np.ndarray, x0: int, x1: int) -> np.ndarray:
    """Returns a median vertical RGBA column sampled across [x0, x1)."""
    return np.median(arr[:, x0:x1, :], axis=1).astype(np.uint8)


def make_wide_settings_button(btn_settings: Image.Image, target_w: int = 452) -> Image.Image:
    """Extends btn-settings.png horizontally (exact Play aspect ratio) without distorting ears or text."""
    src = np.array(btn_settings.convert("RGBA"))
    h, w, _ = src.shape
    clean_col = col_profile(src, 105, 114)

    # Save crisp gear + "Settings" patch before clearing the pill interior.
    label_patch = src[42:102, 60:252, :].copy()

    # Clear interior text/icon across x=56..256, y=38..102 using the button's exact vertical cream gradient.
    blank = src.copy()
    blank[38:102, 56:256, :] = clean_col[38:102, None, :]

    # Insert clean ear-free middle columns so the pill matches btn-play.png's 3.56:1 proportion.
    add = target_w - w
    mid_col = col_profile(blank, 140, 172)
    left = blank[:, :156, :]
    right = blank[:, 156:, :]
    filler = np.repeat(mid_col[:, None, :], add, axis=1)
    wide = np.concatenate([left, filler, right], axis=1)

    # Center the original gear + Settings artwork cleanly onto the wide pill.
    pw = label_patch.shape[1]
    px0 = (target_w - pw) // 2
    wide[42:102, px0:px0 + pw, :] = label_patch
    return Image.fromarray(wide, mode="RGBA")


def make_icon_only_button(
    btn_img: Image.Image,
    icon_box: tuple[int, int, int, int],
    clean_x: tuple[int, int],
    target_w: int = 156,
) -> Image.Image:
    """Builds a compact cat-eared icon-only button directly from a wide sheet button without its text."""
    src = np.array(btn_img.convert("RGBA"))
    h, w, _ = src.shape
    clean_col = col_profile(src, clean_x[0], clean_x[1])
    ix0, iy0, ix1, iy1 = icon_box
    icon_patch = src[iy0:iy1, ix0:ix1, :].copy()

    half_l = target_w // 2
    half_r = target_w - half_l
    out = np.concatenate([src[:, :half_l, :], src[:, w - half_r:, :]], axis=1)
    # Clear any stray icon/text edge pixels inside the pill center while keeping outer bevels & ears intact.
    out[42:96, 24:target_w - 24, :] = clean_col[42:96, None, :]

    # Center the illustrated icon inside the button body (y center around 70).
    ih, iw = icon_patch.shape[:2]
    px0 = (target_w - iw) // 2
    py0 = 70 - ih // 2
    out[py0:py0 + ih, px0:px0 + iw, :] = icon_patch
    return Image.fromarray(out, mode="RGBA")


def make_badge_room_blank(badge_room: Image.Image) -> Image.Image:
    """Clears 'Room MTRG3E • Online' inside badge-room.png, keeping the cat-ear & paw-ear chocolate frame."""
    arr = np.array(badge_room.convert("RGBA"))
    h, w, _ = arr.shape
    # Sample pure interior cream far from the curved borders (y=95, x=36..44).
    cream_rgba = np.median(arr[70:120, 36:44, :], axis=(0, 1)).astype(np.uint8)

    out = arr.copy()
    # For each interior row strictly inside the inner brown outline (y=54..136), fill between left/right cream walls.
    for y in range(54, 137):
        row = arr[y, :, :3]
        is_cream = (row[:, 0] > 225) & (row[:, 1] > 210) & (row[:, 2] > 180)
        left_hits = np.where(is_cream[:95])[0]
        right_hits = np.where(is_cream[w - 95:])[0] + (w - 95)
        if len(left_hits) and len(right_hits):
            xl = int(left_hits[0]) + 1
            xr = int(right_hits[-1])
            if xr > xl:
                out[y, xl:xr, :] = cream_rgba
    return Image.fromarray(out, mode="RGBA")


def make_input_join_code_blank(inp_img: Image.Image) -> Image.Image:
    """Clears the static 'Join by room code' placeholder while preserving the key icon, border & Join button."""
    arr = np.array(inp_img.convert("RGBA"))
    clean_col = col_profile(arr, 392, 428)
    out = arr.copy()
    out[22:83, 74:436, :] = clean_col[22:83, None, :]
    return Image.fromarray(out, mode="RGBA")


def make_bgm_pill_blank(
    img: Image.Image,
    *,
    clean_x: tuple[int, int],
    clear_box: tuple[int, int, int, int],
    circle_box: tuple[int, int, int, int],
    circle_sample: tuple[int, int],
) -> Image.Image:
    """Clears static equalizer, song title, and pause bars inside a BGM pill while keeping all illustration art."""
    arr = np.array(img.convert("RGBA"))
    out = arr.copy()
    clean_col = col_profile(arr, clean_x[0], clean_x[1])
    x0, y0, x1, y1 = clear_box
    out[y0:y1, x0:x1, :] = clean_col[y0:y1, None, :]

    # Clear the static cream '||' pause bars inside the dark brown circle with the clean flat brown circle fill.
    cx0, cy0, cx1, cy1 = circle_box
    sx, sy = circle_sample
    sub = out[cy0:cy1, cx0:cx1, :].copy()
    bright = (sub[..., 0] > 135) & (sub[..., 1] > 102) & (sub[..., 3] > 180)
    bright = dilate_mask(bright, 2)
    flat_brown = np.median(arr[sy - 3:sy + 4, sx - 3:sx + 4, :], axis=(0, 1)).astype(np.uint8)
    sub[bright] = flat_brown
    out[cy0:cy1, cx0:cx1, :] = sub
    return Image.fromarray(out, mode="RGBA")


def make_hud_lap_minimap_blank(img: Image.Image) -> Image.Image:
    """Clears static lap text, timer, and example track inside hud-lap-minimap.png while keeping frame, flag, paw & compass."""
    arr = np.array(img.convert("RGBA"))
    out = arr.copy()

    # 1. Clear 'Lap 1 / 3' text inside the left mint pill (preserving the checkered flag on x=64..110).
    mint_lap_col = col_profile(arr, 306, 318)
    out[126:182, 118:316, :] = mint_lap_col[126:182, None, :]

    # 2. Clear '00:00.00' & 'Best lap --' in the left cream panel (preserving bottom-left paw at y=388..442).
    cream_col = col_profile(arr, 384, 396)
    out[210:356, 38:386, :] = cream_col[210:356, None, :]

    # 3. Clear the static track, cat face, and 'You' inside the right mint minimap well, preserving its border & compass.
    mint_rgba = np.array([206, 232, 211, 255], dtype=np.uint8)
    x0, y0, x1, y1, r = 421, 61, 824, 428, 26
    yy, xx = np.mgrid[y0:y1, x0:x1]
    in_rect = np.ones((y1 - y0, x1 - x0), dtype=bool)
    for cx, cy in [(x0 + r, y0 + r), (x1 - 1 - r, y0 + r), (x0 + r, y1 - 1 - r), (x1 - 1 - r, y1 - 1 - r)]:
        corner_quad = (
            ((xx < x0 + r) if cx == x0 + r else (xx > x1 - 1 - r))
            & ((yy < y0 + r) if cy == y0 + r else (yy > y1 - 1 - r))
        )
        outside_circle = ((xx - cx) ** 2 + (yy - cy) ** 2) > (r ** 2)
        in_rect &= ~(corner_quad & outside_circle)

    # Preserve ONLY the cute bottom-right N paw compass (starts at y=334, below the track curve!).
    in_compass = (xx >= 742) & (yy >= 334)
    clear_mask = in_rect & (~in_compass)
    sub = out[y0:y1, x0:x1, :]
    sub[clear_mask] = mint_rgba
    out[y0:y1, x0:x1, :] = sub
    return Image.fromarray(out, mode="RGBA")


def make_speedometer_assets(arc_img: Image.Image) -> tuple[Image.Image, Image.Image, Image.Image]:
    """Derives clean empty track, golden filled arc, and standalone paw knob from hud-speedometer-arc.png."""
    arr = np.array(arc_img.convert("RGBA"))
    h, w, _ = arr.shape
    mid = w // 2  # 370 (symmetric center is 370.7)

    # 1. Empty track: mirror the clean unfilled right half onto the left half!
    track = arr.copy()
    right_half = arr[:, mid:w, :]
    mirrored = right_half[:, ::-1, :]
    lw = min(mid, mirrored.shape[1])
    track[:, mid - lw:mid, :] = mirrored[:, mirrored.shape[1] - lw:, :]

    # 2. Golden filled arc: recolor the warm tan track band (strictly between dark outlines & preserving ticks).
    fill = track.copy()
    rgb = track[..., :3].astype(np.float32)
    a = track[..., 3]
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    is_band = (a > 200) & (lum >= 115.0)
    xs = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    shade = np.clip((lum - 155.0) / 55.0, -0.35, 0.45)
    r_grad = 255.0 * (1.0 - 0.06 * xs) + shade * 28.0
    g_grad = (214.0 * (1.0 - xs) + 124.0 * xs) + shade * 38.0
    b_grad = (76.0 * (1.0 - xs) + 78.0 * xs) + shade * 36.0
    out_rgb = rgb.copy()
    out_rgb[..., 0] = np.where(is_band, np.clip(r_grad, 0, 255), rgb[..., 0])
    out_rgb[..., 1] = np.where(is_band, np.clip(g_grad, 0, 255), rgb[..., 1])
    out_rgb[..., 2] = np.where(is_band, np.clip(b_grad, 0, 255), rgb[..., 2])
    fill[..., :3] = np.round(out_rgb).astype(np.uint8)

    # 3. Standalone illustrated scalloped paw knob: grow from bright cream interior + strictly its dark brown rim!
    cx, cy = 205.5, 59.5
    rad = 44
    x0, y0 = int(cx - rad), int(cy - rad)
    x1, y1 = x0 + 2 * rad, y0 + 2 * rad
    paw_crop = arr[y0:y1, x0:x1, :].copy()
    pr, pg, pb, pa = paw_crop[..., 0], paw_crop[..., 1], paw_crop[..., 2], paw_crop[..., 3]
    is_dark_rim = (pa > 160) & (pr < 140) & (pg < 98) & (pb < 72)
    interior = flood_fill(~is_dark_rim, [(44, 34), (44, 48)])
    paw_mask = interior | (dilate_mask(interior, 5) & is_dark_rim)
    paw_crop[~dilate_mask(paw_mask, 1), 3] = 0
    paw = trim_rgba(paw_crop, alpha_thresh=4)

    return Image.fromarray(track, mode="RGBA"), Image.fromarray(fill, mode="RGBA"), paw


def make_boost_assets(boost_img: Image.Image) -> tuple[Image.Image, Image.Image]:
    """Derives empty cream boost track and glowing filled boost gauge from hud-boost-gauge.png."""
    arr = np.array(boost_img.convert("RGBA"))
    h, w, _ = arr.shape
    fill = arr.copy()
    track = arr.copy()

    # Seal the curved dark-brown capsule outline cleanly, then flood-fill ONLY its interior!
    r, g, b, a = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]
    is_bar_outline = dilate_mask((a > 180) & (r < 165) & (g < 120) & (b < 95), 1)
    bar_interior = flood_fill(~is_bar_outline, [(266, 86)])
    # Expand 1px back to catch anti-aliased inner edge of the fill, staying strictly inside the outline.
    bar_interior = dilate_mask(bar_interior, 1) & (~((a > 180) & (r < 145) & (g < 102) & (b < 80)))

    rgb = track[..., :3].astype(np.float32)
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    shade = np.clip((lum - 185.0) / 85.0, -0.25, 0.12)
    nr = np.clip(234.0 + shade * 32.0, 0, 255)
    ng = np.clip(218.0 + shade * 32.0, 0, 255)
    nb = np.clip(194.0 + shade * 30.0, 0, 255)
    rgb[..., 0] = np.where(bar_interior, nr, rgb[..., 0])
    rgb[..., 1] = np.where(bar_interior, ng, rgb[..., 1])
    rgb[..., 2] = np.where(bar_interior, nb, rgb[..., 2])
    track[..., :3] = np.round(rgb).astype(np.uint8)

    return Image.fromarray(track, mode="RGBA"), Image.fromarray(fill, mode="RGBA")


def write_preview(sections: list[tuple[str, list[tuple[str, Image.Image]]]]) -> None:
    """Generates preview.html with a dark checkerboard grid for visual crop inspection."""
    total = sum(len(items) for _, items in sections)
    blocks: list[str] = []
    for title, items in sections:
        cards: list[str] = []
        for fname, im in items:
            safe = html.escape(fname)
            cards.append(
                f'      <figure class="card">\n'
                f'        <div class="stage"><img src="public/assets/ui/{safe}" alt="{safe}"></div>\n'
                f'        <figcaption><code>{safe}</code><span>{im.width} × {im.height}</span></figcaption>\n'
                f'      </figure>'
            )
        blocks.append(
            f'  <section>\n'
            f'    <h2>{html.escape(title)} <small>({len(items)})</small></h2>\n'
            f'    <div class="grid">\n'
            + "\n".join(cards)
            + "\n    </div>\n  </section>"
        )

    doc = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Nyankart Extracted UI Assets Preview ({total})</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 24px 28px 48px;
      background: #14171f;
      color: #f4eee4;
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    }}
    header {{
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 24px;
      padding-bottom: 14px;
      border-bottom: 1px solid #2b3242;
    }}
    h1 {{ margin: 0; font-size: 22px; }}
    header p {{ margin: 0; color: #9aa7bf; font-size: 13px; }}
    section {{ margin-bottom: 30px; }}
    h2 {{
      margin: 0 0 12px;
      font-size: 15px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #ffd86b;
    }}
    h2 small {{ color: #8c9bb5; font-weight: 500; }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 14px;
    }}
    .card {{
      margin: 0;
      background: #1c212d;
      border: 1px solid #2d3547;
      border-radius: 12px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }}
    .stage {{
      height: 180px;
      padding: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      background-color: #242936;
      background-image:
        linear-gradient(45deg, #1b1f2a 25%, transparent 25%),
        linear-gradient(-45deg, #1b1f2a 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #1b1f2a 75%),
        linear-gradient(-45deg, transparent 75%, #1b1f2a 75%);
      background-size: 20px 20px;
      background-position: 0 0, 0 10px, 10px -10px, -10px 0;
    }}
    .stage img {{
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
      outline: 1px dashed rgba(255, 216, 107, 0.22);
    }}
    figcaption {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 11px;
      font-size: 12px;
      border-top: 1px solid #2b3242;
      background: #171b25;
    }}
    code {{
      color: #f7f0e2;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 11.5px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }}
    figcaption span {{
      color: #8c9bb5;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex: none;
    }}
  </style>
</head>
<body>
  <header>
    <h1>Nyankart Extracted UI Assets ({total} PNGs)</h1>
    <p>Extracted from transparent <code>menu-sheet.png</code> &amp; <code>hud-sheet.png</code> into <code>public/assets/ui/</code>. Faint yellow dashed outline marks exact trimmed PNG bounds.</p>
  </header>
{chr(10).join(blocks)}
</body>
</html>
"""
    PREVIEW_HTML.write_text(doc, encoding="utf-8")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for stale in OUT_DIR.glob("*.png"):
        stale.unlink()

    menu = Image.open(MENU_SHEET).convert("RGBA")
    hud = Image.open(HUD_SHEET).convert("RGBA")

    sections: list[tuple[str, list[tuple[str, Image.Image]]]] = []

    # 1. Menu — Branding & Tactile Buttons
    badge_room = extract_rgba_crop(menu, (790, 314, 1446, 504), alpha_thresh=4)
    btn_settings = extract_rgba_crop(menu, (96, 852, 419, 994), alpha_thresh=4)
    btn_main_menu = extract_rgba_crop(menu, (419, 852, 740, 994), alpha_thresh=4)

    menu_buttons = [
        ("logo.png", extract_rgba_crop(menu, (114, 298, 760, 514), alpha_thresh=4)),
        ("badge-room.png", badge_room),
        ("btn-play.png", extract_rgba_crop(menu, (96, 656, 754, 850), alpha_thresh=4)),
        ("btn-start-race.png", extract_rgba_crop(menu, (764, 684, 1446, 850), alpha_thresh=4)),
        ("btn-settings.png", btn_settings),
        ("btn-main-menu.png", btn_main_menu),
        ("btn-copy-link.png", extract_rgba_crop(menu, (740, 852, 1118, 994), alpha_thresh=4)),
        ("btn-fullscreen.png", extract_rgba_crop(menu, (1118, 852, 1444, 994), alpha_thresh=4)),
    ]
    sections.append(("Menu — Branding & Buttons", menu_buttons))

    # 2. Menu — Inputs, BGM, Controls & Lobby Slots
    input_join_code = extract_rgba_crop(menu, (1538, 702, 2150, 822), alpha_thresh=4)
    pill_bgm_menu = extract_rgba_crop(menu, (2160, 688, 2628, 830), alpha_thresh=4)

    menu_controls = [
        ("input-join-code.png", input_join_code),
        ("pill-bgm-menu.png", pill_bgm_menu),
        ("select-track.png", extract_rgba_crop(menu, (1534, 874, 1948, 994), alpha_thresh=4)),
        ("select-bot.png", extract_rgba_crop(menu, (1952, 874, 2348, 994), alpha_thresh=4)),
        ("toggle-auto-reset.png", extract_rgba_crop(menu, (2356, 874, 2628, 994), alpha_thresh=4)),
        ("pill-player-count.png", extract_rgba_crop(menu, (1736, 1122, 2016, 1202), alpha_thresh=4)),
        ("slot-player-host.png", extract_rgba_crop(menu, (1732, 1204, 2624, 1322), alpha_thresh=4)),
        ("slot-player-empty.png", extract_rgba_crop(menu, (1736, 1322, 2620, 1428), alpha_thresh=4)),
    ]
    sections.append(("Menu — Inputs, Music & Lobby Slots", menu_controls))

    # 3. Menu — Full Character Cards
    char_cards = [
        ("card-grey.png", extract_rgba_crop(menu, (96, 1136, 352, 1448), alpha_thresh=4)),
        ("card-ginger.png", extract_rgba_crop(menu, (354, 1136, 601, 1448), alpha_thresh=4)),
        ("card-ragdoll-selected.png", extract_rgba_crop(menu, (602, 1094, 882, 1452), alpha_thresh=3)),
        ("card-calico.png", extract_rgba_crop(menu, (883, 1136, 1132, 1448), alpha_thresh=4)),
        ("card-tuxedo.png", extract_rgba_crop(menu, (1134, 1136, 1388, 1448), alpha_thresh=4)),
        ("card-snow.png", extract_rgba_crop(menu, (1392, 1136, 1646, 1448), alpha_thresh=4)),
    ]
    sections.append(("Menu — Character Cards", char_cards))

    # 4. Menu — Standalone Cat Portraits (extracted cleanly from inside each card frame)
    cat_portraits = [
        ("cat-grey.png", extract_cat_portrait(menu, (133, 1192, 315, 1351), tol=42.0, extra_seeds=[(224, 1344)])),
        ("cat-ginger.png", extract_cat_portrait(menu, (389, 1192, 571, 1351), tol=42.0, extra_seeds=[(480, 1344)])),
        ("cat-ragdoll.png", extract_cat_portrait(menu, (652, 1180, 834, 1319), tol=42.0, extra_seeds=[(743, 1312)])),
        ("cat-calico.png", extract_cat_portrait(menu, (913, 1192, 1095, 1351), tol=42.0, extra_seeds=[(1004, 1344)])),
        ("cat-tuxedo.png", extract_cat_portrait(menu, (1169, 1192, 1351, 1351), tol=42.0, extra_seeds=[(1260, 1344)])),
        ("cat-snow.png", extract_cat_portrait(menu, (1427, 1192, 1609, 1351), tol=42.0, extra_seeds=[(1518, 1344)])),
    ]
    sections.append(("Menu — Standalone Cat Portraits", cat_portraits))

    # 5. HUD — Utility Icons, BGM, Lap/Minimap & Gauges
    pill_bgm_race = extract_rgba_crop(hud, (126, 662, 796, 854), alpha_thresh=4)
    hud_lap_minimap = extract_rgba_crop(hud, (934, 354, 1818, 842), alpha_thresh=4)
    hud_speedometer_arc = extract_rgba_crop(hud, (212, 1042, 968, 1268), alpha_thresh=4, largest_only=True)
    hud_boost_gauge = extract_rgba_crop(hud, (318, 1244, 866, 1384), alpha_thresh=4)

    hud_widgets = [
        ("icon-pause.png", extract_rgba_crop(hud, (120, 362, 330, 580), alpha_thresh=4)),
        ("icon-reset.png", extract_rgba_crop(hud, (356, 362, 566, 580), alpha_thresh=4)),
        ("icon-camera.png", extract_rgba_crop(hud, (592, 362, 802, 580), alpha_thresh=4)),
        ("pill-bgm-race.png", pill_bgm_race),
        ("hud-lap-minimap.png", hud_lap_minimap),
        ("hud-speedometer-arc.png", hud_speedometer_arc),
        ("hud-boost-gauge.png", hud_boost_gauge),
        ("badge-item-rocket.png", extract_rgba_crop(hud, (162, 1292, 316, 1380), alpha_thresh=4)),
        ("badge-item-bottle.png", extract_rgba_crop(hud, (866, 1292, 1020, 1380), alpha_thresh=4)),
        ("icon-paw.png", extract_rgba_crop(hud, (150, 1200, 212, 1266), alpha_thresh=4)),
    ]
    sections.append(("HUD — Utility, BGM, Minimap & Gauges", hud_widgets))

    # 6. HUD — Countdown & Ranks
    hud_ranks = [
        ("countdown-3.png", extract_countdown_digit_rgba(hud, (1964, 400, 2070, 544))),
        ("countdown-2.png", extract_countdown_digit_rgba(hud, (2102, 400, 2208, 544))),
        ("countdown-1.png", extract_countdown_digit_rgba(hud, (2238, 400, 2320, 544))),
        ("countdown-go.png", extract_rgba_crop(hud, (2366, 372, 2616, 576), alpha_thresh=4)),
        ("rank-1st.png", extract_rgba_crop(hud, (1958, 594, 2152, 868), alpha_thresh=4)),
        ("rank-2nd.png", extract_rgba_crop(hud, (2176, 636, 2372, 868), alpha_thresh=4)),
        ("rank-3rd.png", extract_rgba_crop(hud, (2394, 636, 2590, 868), alpha_thresh=4)),
    ]
    sections.append(("HUD — Countdown & Ranks", hud_ranks))

    # 7. HUD — Touch Controls
    hud_touch = [
        ("btn-left.png", extract_rgba_crop(hud, (1222, 1078, 1530, 1378), alpha_thresh=4)),
        ("btn-right.png", extract_rgba_crop(hud, (1540, 1076, 1848, 1378), alpha_thresh=4)),
        ("btn-brake.png", extract_rgba_crop(hud, (1926, 1088, 2204, 1378), alpha_thresh=4)),
        ("btn-drift.png", extract_rgba_crop(hud, (2210, 1030, 2618, 1430), alpha_thresh=3)),
    ]
    sections.append(("HUD — Touch Controls", hud_touch))

    # 8. Derived Live Templates & Icon Variants (text-free frames built directly from sheet PNGs)
    spd_track, spd_fill, spd_paw = make_speedometer_assets(hud_speedometer_arc)
    boost_track, boost_fill = make_boost_assets(hud_boost_gauge)
    derived = [
        ("btn-settings-wide.png", make_wide_settings_button(btn_settings, target_w=452)),
        ("btn-settings-icon.png", make_icon_only_button(btn_settings, (62, 46, 102, 95), (105, 114), target_w=156)),
        ("btn-main-menu-icon.png", make_icon_only_button(btn_main_menu, (40, 46, 80, 94), (82, 93), target_w=156)),
        ("badge-room-blank.png", make_badge_room_blank(badge_room)),
        ("input-join-code-blank.png", make_input_join_code_blank(input_join_code)),
        ("pill-bgm-menu-blank.png", make_bgm_pill_blank(
            pill_bgm_menu,
            clean_x=(322, 336),
            clear_box=(36, 26, 334, 92),
            circle_box=(368, 42, 400, 76),
            circle_sample=(384, 36),
        )),
        ("pill-bgm-race-blank.png", make_bgm_pill_blank(
            pill_bgm_race,
            clean_x=(408, 444),
            clear_box=(44, 48, 438, 146),
            circle_box=(538, 64, 594, 124),
            circle_sample=(566, 65),
        )),
        ("hud-lap-minimap-blank.png", make_hud_lap_minimap_blank(hud_lap_minimap)),
        ("hud-speedometer-track.png", spd_track),
        ("hud-speedometer-fill.png", spd_fill),
        ("hud-speedometer-paw.png", spd_paw),
        ("hud-boost-track.png", boost_track),
        ("hud-boost-fill.png", boost_fill),
    ]
    sections.append(("Derived — Live Templates & Icon Variants", derived))

    GAME_UI_DIR.mkdir(parents=True, exist_ok=True)
    for stale in GAME_UI_DIR.glob("*.png"):
        if stale.name not in WIRED_FILES:
            stale.unlink()

    total = 0
    wired = 0
    for _, items in sections:
        for fname, im in items:
            dest = OUT_DIR / fname
            im.save(dest, optimize=True)
            total += 1
            if fname in WIRED_FILES:
                im.save(GAME_UI_DIR / fname, optimize=True)
                wired += 1
            print(f"wrote {dest.relative_to(ROOT)}  ({im.width}x{im.height})")

    write_preview(sections)
    print(f"Done: {total} UI assets extracted ({wired} synced to assets/ui/) + preview.html updated.")


if __name__ == "__main__":
    main()
