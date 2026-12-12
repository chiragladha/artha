import Foundation

/// Spending categories, matching the Key tab in the Sheet.
/// Colours come from India's currency notes (see the iOS plan's design system).
public enum Category: String, CaseIterable, Codable, Sendable, Identifiable {
    case food = "Food"
    case travel = "Travel"
    case tech = "Tech"
    case investment = "Investment"
    case lifestyle = "Lifestyle"
    case rent = "Rent"
    case family = "Family"
    case experience = "Experience"
    case creditCard = "Credit Card Spends"
    case misc = "Misc"
    case others = "Others"

    public var id: String { rawValue }

    /// Sheet text → category; unknown or blank text becomes Others.
    public init(sheetName: String) {
        let t = sheetName.trimmingCharacters(in: .whitespaces).lowercased()
        self = Category.allCases.first { $0.rawValue.lowercased() == t } ?? .others
    }

    /// RGB hex of the category's note colour.
    public var hex: UInt32 {
        switch self {
        case .food: 0xF0CB5E        // ₹200 yellow
        case .travel: 0x86BFE6      // ₹50 blue
        case .investment: 0xA9C97C  // ₹20 sage
        case .rent: 0xC7A089        // ₹10 cocoa
        case .tech: 0xB6B2A8        // ₹500 stone
        case .experience: 0xB3A8E2  // ₹100 lavender
        case .lifestyle: 0xE8A3C0
        case .creditCard: 0x86CBBE
        case .family: 0xF2B48F
        case .misc, .others: 0xCFCCD9
        }
    }
}
