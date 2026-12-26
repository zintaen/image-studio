import Foundation
import Vision
import CoreImage

// Private command line worker. Input is normalized to upright PNG by editor.py.
@available(macOS 14.0, *)
func run(_ action: String, _ input: URL, _ output: URL) throws {
    let requestHandler = VNImageRequestHandler(url: input, options: [:])
    if action == "face" {
        let request = VNDetectFaceRectanglesRequest()
        try requestHandler.perform([request])
        let rects = (request.results ?? []).map { result -> [Double] in
            let rect = result.boundingBox
            return [Double(rect.minX), Double(1 - rect.maxY), Double(rect.width), Double(rect.height)]
        }
        guard !rects.isEmpty else { exit(3) }
        try JSONEncoder().encode(rects).write(to: output)
    } else if action == "cutout" {
        let request = VNGenerateForegroundInstanceMaskRequest()
        try requestHandler.perform([request])
        guard let result = request.results?.first, !result.allInstances.isEmpty else { exit(3) }
        let mask = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: requestHandler)
        let context = CIContext(options: [.cacheIntermediates: false])
        try context.writePNGRepresentation(of: CIImage(cvPixelBuffer: mask), to: output,
                                           format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())
    } else if action == "tag" {
        let request = VNClassifyImageRequest()
        try requestHandler.perform([request])
        let labels = (request.results ?? []).prefix(6).map { $0.identifier }
        try JSONEncoder().encode(labels).write(to: output)
    } else {
        exit(2)
    }
}
if #available(macOS 14.0, *), CommandLine.arguments.count == 4 {
    do {
        try run(CommandLine.arguments[1], URL(fileURLWithPath: CommandLine.arguments[2]),
                URL(fileURLWithPath: CommandLine.arguments[3]))
    } catch {
        FileHandle.standardError.write(Data(error.localizedDescription.utf8))
        exit(4)
    }
} else {
    exit(2)
}
