import Foundation
#if canImport(FoundationModels)
import FoundationModels
if #available(macOS 26.0, *) {
    if SystemLanguageModel.default.isAvailable {
        let action = CommandLine.arguments.last ?? "check"
        if action == "check" { print("available"); exit(0) }
        let text = String(decoding:FileHandle.standardInput.readDataToEndOfFile(),as:UTF8.self)
        let instruction = action == "translate" ? "Translate this Vietnamese image prompt faithfully into English. Return only the English prompt." : "Rewrite this image prompt concisely in the original language. Retain its subject, constraints and quoted text. Refine lighting, framing and composition. Return only the new prompt."
        do {
            let session = LanguageModelSession(instructions: instruction)
            let answer = try await session.respond(to:text)
            print(answer.content)
            exit(0)
        } catch { exit(2) }
    }
}
#endif
exit(1)
