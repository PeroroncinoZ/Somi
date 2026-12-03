// Redraws a transparent cutout in Somi's flat cel style (D-049): every colour
// snaps to Somi's palette, dark line work is thickened, and a solid outline is
// added around the silhouette. Optionally recolours the light-blue hair and
// mirrors the image. Writes a new file; the input is only read.
// Usage: swift cel-shade.swift <in> <out> <maxSide> [--outline N] [--thicken]
//        [--hair RRGGBB,RRGGBB] [--mirror]
import AppKit

let args = CommandLine.arguments
guard args.count >= 4, let src = NSImage(contentsOfFile: args[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil),
      let maxSide = Double(args[3]) else { print("usage: in out maxSide [--outline N] [--thicken] [--hair light,shade] [--mirror]"); exit(1) }
func opt(_ name: String) -> String? { args.firstIndex(of: name).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
let outlinePx = Int(opt("--outline") ?? "0") ?? 0
let thicken = args.contains("--thicken"), mirror = args.contains("--mirror")

typealias RGB = (Double, Double, Double)
func hex(_ s: String) -> RGB {
  let v = Int(s, radix: 16) ?? 0
  return (Double((v >> 16) & 255), Double((v >> 8) & 255), Double(v & 255))
}
// Somi's palette, sampled from capri-cutout.
let pink = hex("f7b4e4"), pinkShade = hex("f2a2dc"), black = hex("19161c"), outline = hex("3a0c56")
let hairLight = hex("b8daf8"), hairShade = hex("96d2f6"), eye = hex("3fdcff"), white = hex("ffffff"), band = hex("7a3aa0")
let palette: [RGB] = [pink, pinkShade, black, outline, hairLight, hairShade, eye, white, band]
var hairSwap: [Int: RGB] = [:]
if let h = opt("--hair") {
  let parts = h.split(separator: ",").map(String.init)
  if parts.count == 2 { hairSwap[4] = hex(parts[0]); hairSwap[5] = hex(parts[1]) }
}

let scale = min(1, maxSide / Double(max(src.width, src.height)))
let pad = outlinePx + 2
let w = Int(Double(src.width) * scale) + pad * 2, h = Int(Double(src.height) * scale) + pad * 2
var px = [UInt8](repeating: 0, count: w * h * 4)
let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.interpolationQuality = .high
if mirror { ctx.translateBy(x: CGFloat(w), y: 0); ctx.scaleBy(x: -1, y: 1) }
ctx.draw(src, in: CGRect(x: pad, y: pad, width: w - pad * 2, height: h - pad * 2))

func idx(_ x: Int, _ y: Int) -> Int { (y * w + x) * 4 }
func nearest(_ c: RGB) -> Int {
  var best = 0, bestD = Double.infinity
  for (i, p) in palette.enumerated() {
    // Weighted distance; hue matters more than lightness for line vs fill.
    let d = 2 * pow(c.0 - p.0, 2) + 4 * pow(c.1 - p.1, 2) + 3 * pow(c.2 - p.2, 2)
    if d < bestD { bestD = d; best = i }
  }
  return best
}

// 1. Snap colours (un-premultiply first). Remember which palette slot each pixel took.
var slot = [Int](repeating: -1, count: w * h)
for y in 0..<h { for x in 0..<w {
  let i = idx(x, y), a = Double(px[i + 3])
  if a < 40 { continue }
  let c = (Double(px[i]) * 255 / a, Double(px[i + 1]) * 255 / a, Double(px[i + 2]) * 255 / a)
  slot[y * w + x] = nearest(c)
} }
// 2. Thicken dark line work by one pixel so thin strokes read like Somi's.
if thicken {
  let before = slot
  for y in 1..<(h - 1) { for x in 1..<(w - 1) where before[y * w + x] >= 0 {
    let s = before[y * w + x]
    if s == 2 || s == 3 || s == 6 || s == 7 { continue } // keep lines, eyes and highlights as they are
    for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
      let n = before[(y + dy) * w + x + dx]
      if n == 3 || n == 2 { slot[y * w + x] = n; break }
    }
  } }
}
// 2b. Flatten speckles left by snapping soft gradients: each fill pixel takes
// the most common fill colour around it (lines and eyes are left alone).
let fills: Set<Int> = [0, 1, 4, 5]
for _ in 0..<3 {
  let before = slot
  for y in 3..<(h - 3) { for x in 3..<(w - 3) where fills.contains(before[y * w + x]) {
    var count = [Int](repeating: 0, count: palette.count)
    for dy in -3...3 { for dx in -3...3 {
      let n = before[(y + dy) * w + x + dx]
      if fills.contains(n) { count[n] += 1 }
    } }
    slot[y * w + x] = count.indices.max { count[$0] < count[$1] }!
  } }
}
// 3. Paint the snapped colours back.
for k in 0..<(w * h) where slot[k] >= 0 {
  let c = hairSwap[slot[k]] ?? palette[slot[k]]
  let i = k * 4, a = Double(px[i + 3]) / 255
  px[i] = UInt8(c.0 * a); px[i + 1] = UInt8(c.1 * a); px[i + 2] = UInt8(c.2 * a)
}
// 4. Solid outline around the silhouette.
if outlinePx > 0 {
  let alpha = (0..<(w * h)).map { px[$0 * 4 + 3] }
  let r = outlinePx
  for y in 0..<h { for x in 0..<w where alpha[y * w + x] < 200 {
    var hit = false
    outer: for dy in -r...r { for dx in -r...r where dx * dx + dy * dy <= r * r {
      let nx = x + dx, ny = y + dy
      if nx >= 0, ny >= 0, nx < w, ny < h, alpha[ny * w + nx] >= 200 { hit = true; break outer }
    } }
    if hit {
      let i = idx(x, y)
      px[i] = UInt8(outline.0); px[i + 1] = UInt8(outline.1); px[i + 2] = UInt8(outline.2); px[i + 3] = 255
    }
  } }
}
try! NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[2]))
print("cel-shaded \(args[1].split(separator: "/").last!) → \(w)x\(h)")
