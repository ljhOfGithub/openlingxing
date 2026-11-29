import Foundation
import Vision
import ImageIO

guard CommandLine.arguments.count == 3 else {
    fputs("用法：ocr-ui 图片目录 输出JSON\n", stderr)
    exit(2)
}
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let output = URL(fileURLWithPath: CommandLine.arguments[2])
let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
    .filter { ["jpg", "jpeg", "png"].contains($0.pathExtension.lowercased()) }
    .sorted { $0.lastPathComponent < $1.lastPathComponent }
var report: [[String: Any]] = []
var failed = false
for file in files {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        report.append(["file": file.lastPathComponent, "error": "无法读取图片"])
        failed = true
        continue
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true
    do {
        try VNImageRequestHandler(cgImage: image).perform([request])
        let rows: [[String: Any]] = (request.results ?? []).compactMap { observation in
            guard let result = observation.topCandidates(1).first else { return nil }
            return ["text": result.string, "confidence": result.confidence,
                    "box": [observation.boundingBox.minX, observation.boundingBox.minY,
                            observation.boundingBox.width, observation.boundingBox.height]]
        }
        report.append(["file": file.lastPathComponent, "width": image.width,
                       "height": image.height, "rows": rows])
    } catch {
        report.append(["file": file.lastPathComponent, "error": error.localizedDescription])
        failed = true
    }
}
try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]).write(to: output)
print("完成 \(files.count) 张界面截图 OCR，结果：\(output.path)")
exit(failed ? 1 : 0)
