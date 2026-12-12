# Artha for iPhone

Native SwiftUI app (iOS 18+). Plan: local-first store, syncing to your own Google Sheet through the Apps Script in `../apps-script`.

- `Artha/`: the app (folder is synced into Xcode automatically: new files just appear)
- `ArthaKit/`: shared Swift package (categories, money formatting; later the store and sync). Run its tests with `swift test` inside `ArthaKit/`.
- `Config/Base.xcconfig`: shared settings. Copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig` for your own Apple team and bundle prefix; it is git-ignored.

Brand: the अR monogram from the marketing kit, violet `#7c6af5` on ink `#17151f` and paper `#efebe3`.
