import Foundation
import StoreKit
import Capacitor
import UIKit
import Vision
import CoreImage
import Photos

@objc(StoreKitPlugin)
public class StoreKitPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StoreKitPlugin"
    public let jsName = "StoreKit"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProduct", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restorePurchases", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getEntitlements", returnType: CAPPluginReturnPromise)
    ]

    private var updatesTask: Task<Void, Never>?

    override public func load() {
        updatesTask = Task.detached(priority: .background) { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let transaction) = result {
                    await transaction.finish()
                    let ids = await Self.collectEntitlements()
                    await MainActor.run { [weak self] in
                        self?.notifyListeners("entitlementUpdated", data: [
                            "entitledProductIds": ids
                        ])
                    }
                }
            }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    private static func collectEntitlements() async -> [String] {
        var ids = Set<String>()
        for await result in Transaction.currentEntitlements {
            if case .verified(let transaction) = result, transaction.revocationDate == nil {
                ids.insert(transaction.productID)
            }
        }
        return Array(ids).sorted()
    }

    @objc func getProduct(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty else {
            call.reject("Missing productId")
            return
        }
        Task {
            do {
                let products = try await Product.products(for: [productId])
                if let product = products.first {
                    call.resolve([
                        "available": true,
                        "id": product.id,
                        "displayName": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice
                    ])
                } else {
                    call.resolve([
                        "available": false,
                        "id": productId
                    ])
                }
            } catch {
                call.reject("Failed to load product: \(error.localizedDescription)")
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty else {
            call.reject("Missing productId")
            return
        }
        Task { @MainActor in
            do {
                let products = try await Product.products(for: [productId])
                guard let product = products.first else {
                    call.reject("Product is not currently available from the App Store.")
                    return
                }
                let result = try await product.purchase()
                switch result {
                case .success(let verification):
                    switch verification {
                    case .verified(let transaction):
                        await transaction.finish()
                        call.resolve([
                            "status": "purchased",
                            "productId": transaction.productID,
                            "transactionId": String(transaction.id)
                        ])
                    case .unverified(_, let error):
                        call.reject("Transaction verification failed: \(error.localizedDescription)")
                    }
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                case .pending:
                    call.resolve(["status": "pending"])
                @unknown default:
                    call.resolve(["status": "cancelled"])
                }
            } catch {
                call.reject("Purchase failed: \(error.localizedDescription)")
            }
        }
    }

    @objc func restorePurchases(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                let ids = await Self.collectEntitlements()
                call.resolve(["entitledProductIds": ids])
            } catch {
                call.reject("Restore failed: \(error.localizedDescription)")
            }
        }
    }

    @objc func getEntitlements(_ call: CAPPluginCall) {
        Task {
            let ids = await Self.collectEntitlements()
            call.resolve(["entitledProductIds": ids])
        }
    }
}

@objc(VisionPhotoPlugin)
public class VisionPhotoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VisionPhotoPlugin"
    public let jsName = "VisionPhoto"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "segmentAndDetect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveImageToPhotos", returnType: CAPPluginReturnPromise)
    ]

    private static let ciContext = CIContext(options: nil)

    private static func decodeImage(_ rawBase64: String) -> UIImage? {
        var clean = rawBase64
        if let comma = clean.firstIndex(of: ",") {
            clean = String(clean[clean.index(after: comma)...])
        }
        clean = clean.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = Data(base64Encoded: clean, options: .ignoreUnknownCharacters) else {
            return nil
        }
        return UIImage(data: data)
    }

    private static func normalizeUp(_ image: UIImage, maxDim: CGFloat = 1600) -> UIImage {
        let size = image.size
        guard size.width > 0 && size.height > 0 else { return image }
        let scale = min(1.0, maxDim / max(size.width, size.height))
        let target = CGSize(width: max(1, round(size.width * scale)), height: max(1, round(size.height * scale)))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = false
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }

    @objc func segmentAndDetect(_ call: CAPPluginCall) {
        guard let rawB64 = call.getString("imageBase64"), !rawB64.isEmpty,
              let decoded = Self.decodeImage(rawB64) else {
            call.reject("Missing or invalid imageBase64")
            return
        }

        Task.detached(priority: .userInitiated) {
            let normalized = Self.normalizeUp(decoded)
            guard let cgImage = normalized.cgImage else {
                call.resolve(["segmentedBase64": NSNull(), "face": NSNull(), "engine": "fallback"])
                return
            }

            let faceReq = VNDetectFaceRectanglesRequest()
            let segReq = VNGeneratePersonSegmentationRequest()
            segReq.qualityLevel = .accurate
            segReq.outputPixelFormat = kCVPixelFormatType_OneComponent8

            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
            var segSucceeded = true
            do {
                try handler.perform([faceReq, segReq])
            } catch {
                segSucceeded = false
                try? handler.perform([faceReq])
            }

            var faceObj: [String: Double]? = nil
            if let bestFace = faceReq.results?.max(by: { ($0.boundingBox.width * $0.boundingBox.height) < ($1.boundingBox.width * $1.boundingBox.height) }) {
                let bb = bestFace.boundingBox
                faceObj = [
                    "x": Double(bb.origin.x),
                    "y": Double(1.0 - bb.origin.y - bb.size.height),
                    "width": Double(bb.size.width),
                    "height": Double(bb.size.height)
                ]
            }

            var segB64: String? = nil
            if segSucceeded, let maskBuffer = segReq.results?.first?.pixelBuffer {
                let inputCI = CIImage(cgImage: cgImage)
                let maskCI = CIImage(cvPixelBuffer: maskBuffer)
                let sx = inputCI.extent.width / max(1, maskCI.extent.width)
                let sy = inputCI.extent.height / max(1, maskCI.extent.height)
                let scaledMask = maskCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
                let blurredMask = scaledMask
                    .clampedToExtent()
                    .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 1.0])
                    .cropped(to: inputCI.extent)
                let transparentBg = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: 0)).cropped(to: inputCI.extent)
                let blended = inputCI.applyingFilter("CIBlendWithMask", parameters: [
                    kCIInputBackgroundImageKey: transparentBg,
                    kCIInputMaskImageKey: blurredMask
                ])
                if let outCg = Self.ciContext.createCGImage(blended, from: inputCI.extent) {
                    let outImg = UIImage(cgImage: outCg, scale: 1.0, orientation: .up)
                    if let pngData = outImg.pngData() {
                        segB64 = "data:image/png;base64," + pngData.base64EncodedString()
                    }
                }
            }

            if let segB64 = segB64 {
                call.resolve([
                    "segmentedBase64": segB64,
                    "face": faceObj as Any,
                    "engine": "vision"
                ])
            } else {
                call.resolve([
                    "segmentedBase64": NSNull(),
                    "face": faceObj as Any,
                    "engine": "fallback"
                ])
            }
        }
    }

    @objc func saveImageToPhotos(_ call: CAPPluginCall) {
        guard let rawB64 = call.getString("imageBase64"), !rawB64.isEmpty,
              let img = Self.decodeImage(rawB64) else {
            call.resolve(["saved": false, "error": "Invalid image data"])
            return
        }

        Task {
            let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
            guard status == .authorized || status == .limited else {
                call.resolve(["saved": false, "error": "Photo Library permission denied"])
                return
            }
            do {
                try await PHPhotoLibrary.shared().performChanges {
                    PHAssetChangeRequest.creationRequestForAsset(from: img)
                }
                call.resolve(["saved": true])
            } catch {
                call.resolve(["saved": false, "error": error.localizedDescription])
            }
        }
    }
}
