# Third-party code and recipes in the dashboard

Code and recipes adapted from other projects, with their licenses. Credits also sit in comments where the code lives. Icons have their own notice in `public/icons/LICENSES.txt`.

| What | Where it's used | From | License |
|---|---|---|---|
| NumberFlow (rolling digits) | `components/ui/number-flow.tsx` | layro.dev, @preetsuthar17/number-flow | MIT |
| Skeleton sheen | `skeleton` in `app/globals.css` | BoardUI, boardui.com | MIT |
| Text shimmer | `text-shimmer` in `app/globals.css` | beUI, beui.dev (Saurabh Chauhan) | MIT |
| Switch press stretch | `components/ui/switch.tsx` | beUI, beui.dev (Saurabh Chauhan) | MIT |
| Spring constants (UIKit switch and segmented control) | `--spring-switch`, `--spring-segmented` in `app/globals.css` | Astryx, github.com/meta/astryx (Meta Platforms) | MIT |
| Empty state structure (icon, title, line, actions; compact) | `Empty` in `components/states.tsx` | Astryx EmptyState (Meta Platforms) | MIT |
| Skeletons shaped like content, and content that sharpens in | `TableSkeleton`, `ListSkeleton`, `StatsSkeleton`, `SettingsSkeleton`, `reveal` | BoardUI Skeleton, boardui.com | MIT |
| Switch card and toast store patterns | `SwitchRow` in `components/settings/card.tsx`, `components/toast.tsx` | BoardUI, boardui.com | MIT |
| Stateful button (loading, then done) | `mutation` on `components/ui/button.tsx` | beUI button-stateful (Saurabh Chauhan); Aceternity's stateful button as a reference only | MIT (beUI) |
| Column chart, axis scale, chart/table toggle and data table | `components/ui/chart.tsx` | calendar-app-design, github.com/kargulstudio/calender-app-design (Kargul Studio) | MIT |
| Isometric drawing kit (projection, solids, lines) for the landing hero figure | `scripts/hero-figure/kit/` (its LICENSE is beside it), rendered into `components/landing/hero-figure/` | Anatomy, github.com/wheresryan22/anatomy (Ryan) | MIT |
| Menu dropdown and toast transitions | `menu-pop`, `toast-in`, `toast-out` in `app/globals.css` | transitions.dev (Jakub Antalik) | Transitions.dev License: free recipes for personal and commercial use; the library itself may not be redistributed |

The spring curves are computed as CSS `linear()` easings from each library's spring constants, not copied.

## MIT License

Applies to the MIT-licensed items above. Copyright (c) 2026 Saurabh Chauhan (beUI); Copyright (c) Meta Platforms, Inc. and affiliates (Astryx); Copyright (c) 2026 Kargul Studio (calendar-app-design); Copyright (c) 2026 Ryan (Anatomy); copyright their authors (Layro number-flow, BoardUI).

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
