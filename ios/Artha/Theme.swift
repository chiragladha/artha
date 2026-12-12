import SwiftUI
import ArthaKit

/// Brand palette from the marketing monogram (marketing/logo/monogram.html):
/// violet #7c6af5, ink #17151f, warm paper #efebe3. Category colours stay the rupee-note pastels.
enum Theme {
    static let paper = Color(light: 0xEFEBE3, dark: 0x17151F)
    static let card = Color(light: 0xFFFFFF, dark: 0x221F2C)
    static let ink = Color(light: 0x17151F, dark: 0xEFEBE3)
    static let muted = Color(light: 0x7A7585, dark: 0xA9A4B4)
    static let brand = Color(light: 0x7C6AF5, dark: 0xA99BFF)
    static let brandSoft = Color(light: 0xE6E1FB, dark: 0x2A2545)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255)
    }

    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { traits in
            let h = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((h >> 16) & 0xFF) / 255,
                           green: CGFloat((h >> 8) & 0xFF) / 255,
                           blue: CGFloat(h & 0xFF) / 255, alpha: 1)
        })
    }
}

extension ArthaKit.Category {
    var color: Color { Color(hex: hex) }
}
