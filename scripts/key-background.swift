// Copies an image with its flat background made transparent (flood fill from
// the borders, stopping at the character's outlines), optionally cropping off
// the bottom (e.g. a caption) and scaling to a maximum side.
// Usage: swift key-background.swift <in> <out> <maxSide> <keepTopFraction>
// The input file is only read.
import AppKit

let a = CommandLine.arguments
guard a.count == 5, let src = NSImage(contentsOfFile: a[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil),
      let maxSide = Double(a[3]), let keep = Double(a[4]) else { print("usage: in out maxSide keepTopFraction"); exit(1) }
let w = src.width, h = Int(Double(src.height) * keep)
var px = [UInt8](repeating: 0, count: w * h * 4)
let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(src, in: CGRect(x: 0, y: h - src.height, width: w, height: src.height)) // keeps the top `keep` part
func at(_ x: Int, _ y: Int) -> Int { (y * w + x) * 4 }
// Background colour: average of the four corners.
var bg = [0.0, 0.0, 0.0]
for (x, y) in [(2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3)] { for c in 0..<3 { bg[c] += Double(px[at(x, y) + c]) / 4 } }
func dist(_ i: Int) -> Double { sqrt((0..<3).reduce(0.0) { $0 + pow(Double(px[i + $1]) - bg[$1], 2) }) }
let hard = 26.0, soft = 52.0
var seen = [Bool](repeating: false, count: w * h)
var stack: [(Int, Int)] = []
for x in 0..<w { stack.append((x, 0)); stack.append((x, h - 1)) }
for y in 0..<h { stack.append((0, y)); stack.append((w - 1, y)) }
while let (x, y) = stack.popLast() {
  if x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] { continue }
  let i = at(x, y), d = dist(i)
  if d > soft { continue }
  seen[y * w + x] = true
  // Fully clear inside the background, fade the anti-aliased rim.
  let alpha = d <= hard ? 0.0 : (d - hard) / (soft - hard)
  for c in 0..<4 { px[i + c] = UInt8(Double(px[i + c]) * alpha) }
  if d <= hard { stack.append((x + 1, y)); stack.append((x - 1, y)); stack.append((x, y + 1)); stack.append((x, y - 1)) }
}
let keyed = ctx.makeImage()!
let scale = min(1, maxSide / Double(max(w, h)))
let ow = Int(Double(w) * scale), oh = Int(Double(h) * scale)
let out = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
out.interpolationQuality = .high
out.draw(keyed, in: CGRect(x: 0, y: 0, width: ow, height: oh))
try! NSBitmapImageRep(cgImage: out.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2]))
print("keyed \(a[1].split(separator: "/").last!) → \(ow)x\(oh), background rgb(\(Int(bg[0])),\(Int(bg[1])),\(Int(bg[2])))")
