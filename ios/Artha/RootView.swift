import SwiftUI

struct RootView: View {
    @State private var showAdd = false

    var body: some View {
        TabView {
            Tab("Today", systemImage: "sun.max") { TodayView(showAdd: $showAdd) }
            Tab("Review", systemImage: "rectangle.stack") {
                ComingSoon(title: "Review", detail: "Gmail rows to keep, fix or mark as duplicates.", milestone: "M2")
            }
            Tab("Insights", systemImage: "chart.bar") {
                ComingSoon(title: "Insights", detail: "Your month by category, trend and forecast.", milestone: "M2")
            }
            Tab("Me", systemImage: "person.crop.circle") {
                ComingSoon(title: "Me", detail: "Connect your Sheet, nudge time and categories.", milestone: "M1")
            }
        }
        .tint(Theme.brand)
        .sheet(isPresented: $showAdd) {
            ComingSoon(title: "Add expense", detail: "Amount first, name, category, mode, date.", milestone: "M1")
                .presentationDetents([.medium])
        }
    }
}

struct TodayView: View {
    @Binding var showAdd: Bool

    var body: some View {
        NavigationStack {
            ZStack(alignment: .bottomTrailing) {
                Theme.paper.ignoresSafeArea()
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(Date.now, format: .dateTime.weekday(.wide).day().month(.wide))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.muted)
                        Text("₹0 today")
                            .font(.system(size: 44, weight: .heavy, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(Theme.ink)
                        VStack(alignment: .leading, spacing: 8) {
                            Label("Not connected to your Sheet yet", systemImage: "link")
                                .font(.headline)
                                .foregroundStyle(Theme.ink)
                            Text("Connecting arrives in M1. This build checks that Artha installs and opens on your iPhone.")
                                .font(.subheadline)
                                .foregroundStyle(Theme.muted)
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.card, in: .rect(cornerRadius: 16))
                    }
                    .padding(20)
                }
                Button { showAdd = true } label: {
                    Image(systemName: "plus")
                        .font(.title2.weight(.semibold))
                        .foregroundStyle(.white)
                        .frame(width: 60, height: 60)
                        .background(Theme.brand, in: .circle)
                        .shadow(color: Theme.brand.opacity(0.4), radius: 10, y: 6)
                }
                .accessibilityLabel("Add expense")
                .padding(20)
            }
            .navigationTitle("Artha")
            .toolbarBackground(Theme.paper, for: .navigationBar)
        }
    }
}

struct ComingSoon: View {
    let title: String
    let detail: String
    let milestone: String

    var body: some View {
        ZStack {
            Theme.paper.ignoresSafeArea()
            VStack(spacing: 10) {
                Image("Mark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 84)
                    .foregroundStyle(Theme.brand)
                    .accessibilityHidden(true)
                Text(title).font(.title2.weight(.bold)).foregroundStyle(Theme.ink)
                Text(detail).font(.body).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                Text("Coming in \(milestone)")
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 12).padding(.vertical, 5)
                    .background(Theme.brandSoft, in: .capsule)
                    .foregroundStyle(Theme.brand)
            }
            .padding(32)
        }
    }
}

#Preview { RootView() }
