import Testing
@testable import ArthaKit

@Test func sheetCategoryNamesMapBack() {
    #expect(Category(sheetName: "food") == .food)
    #expect(Category(sheetName: " Credit Card Spends ") == .creditCard)
    #expect(Category(sheetName: "") == .others)
    #expect(Category(sheetName: "Something new") == .others)
}

@Test func rupeesUseIndianGrouping() {
    #expect(Money.format(1248) == "₹1,248")
    #expect(Money.format(123456) == "₹1,23,456")
    #expect(Money.format(40.5) == "₹40.50")
}
