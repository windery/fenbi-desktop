// 截图后期（make.mjs 用，common.mjs 按需编译）：按 JSON 规格打码（高斯模糊，只模糊框内自己的像素，框外不渗进来）、
// 裁剪、缩放、编码。
// 用法：img spec.json     spec = [{ "in": 路径, "out": 路径, "ops": [...], "format": "png"|"jpeg", "quality": 0.85 }]
// ops：{ "blur": [[x,y,w,h], …], "sigma": 24 } / { "crop": [x,y,w,h] } / { "width": 1720 }
// 坐标都是当前图像的像素，左上原点。
import AppKit
import CoreImage
import UniformTypeIdentifiers

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CIContext(options: [.workingColorSpace: srgb, .outputColorSpace: srgb])

func blurRegion(_ img: CIImage, _ r: [Double], _ sigma: Double) -> CIImage {
  let H = img.extent.height
  let rect = CGRect(x: r[0], y: H - r[1] - r[3], width: r[2], height: r[3]).integral.intersection(img.extent)
  if rect.isEmpty { return img }
  let part = img.cropped(to: rect).clampedToExtent()
  let f = CIFilter(name: "CIGaussianBlur")!
  f.setValue(part, forKey: kCIInputImageKey)
  f.setValue(sigma, forKey: kCIInputRadiusKey)
  let blurred = f.outputImage!.cropped(to: rect)
  return blurred.composited(over: img)
}

let specs = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [[String: Any]]
for spec in specs {
  let src = CIImage(contentsOf: URL(fileURLWithPath: spec["in"] as! String))!
  // CIImage 读文件时已按文件里的色彩配置（截图是 Display P3）转进工作空间，渲染时再转成 sRGB；这里不再手动转，免得转两遍颜色变艳
  var img = src
  img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
  for op in spec["ops"] as? [[String: Any]] ?? [] {
    if let rects = op["blur"] as? [[Double]] {
      let sigma = op["sigma"] as? Double ?? 24
      for r in rects { img = blurRegion(img, r, sigma) }
    } else if let c = op["crop"] as? [Double] {
      let H = img.extent.height
      let rect = CGRect(x: c[0], y: H - c[1] - c[3], width: c[2], height: c[3]).integral.intersection(img.extent)
      img = img.cropped(to: rect).transformed(by: CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
    } else if let w = op["width"] as? Double {
      let scale = w / img.extent.width
      let f = CIFilter(name: "CILanczosScaleTransform")!
      f.setValue(img, forKey: kCIInputImageKey)
      f.setValue(scale, forKey: kCIInputScaleKey)
      f.setValue(1.0, forKey: kCIInputAspectRatioKey)
      img = f.outputImage!
      let e = img.extent.integral
      img = img.cropped(to: CGRect(x: e.minX, y: e.minY, width: (img.extent.width).rounded(), height: (img.extent.height).rounded()))
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
  }
  let cg = ctx.createCGImage(img, from: img.extent, format: .RGBA8, colorSpace: srgb)!
  let out = URL(fileURLWithPath: spec["out"] as! String)
  let jpeg = (spec["format"] as? String) == "jpeg"
  let dest = CGImageDestinationCreateWithURL(out as CFURL, (jpeg ? UTType.jpeg : UTType.png).identifier as CFString, 1, nil)!
  var props: [CFString: Any] = [:]
  if jpeg { props[kCGImageDestinationLossyCompressionQuality] = spec["quality"] as? Double ?? 0.85 }
  CGImageDestinationAddImage(dest, cg, props as CFDictionary)
  CGImageDestinationFinalize(dest)
  print(out.lastPathComponent, cg.width, "x", cg.height)
}
