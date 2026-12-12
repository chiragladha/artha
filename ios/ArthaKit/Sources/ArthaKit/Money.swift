import Foundation

public enum Money {
    /// "₹1,248" (Indian grouping: ₹1,23,456), whole rupees unless there are paise.
    public static func format(_ amount: Double) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "en_IN")
        let digits = amount.rounded() == amount ? 0 : 2
        f.minimumFractionDigits = digits
        f.maximumFractionDigits = digits
        return "₹" + (f.string(from: NSNumber(value: amount)) ?? String(amount))
    }
}
