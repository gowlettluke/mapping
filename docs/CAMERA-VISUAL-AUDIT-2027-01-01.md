# Public camera visual deduplication audit — 1 January 2027

The isolated [audit run](https://github.com/gowlettluke/mapping/actions/runs/53075450899) downloaded all 217 SEQ Weather catalogue stills and 137 public TMR traffic stills (354/354 HTTP image retrievals). All 15 contact sheets (354 images) and seven side-by-side sheets (81 candidate pairs) were visually reviewed. Candidate selection included every pair within 250 m and geographically distant pairs with similar thumbnail colour or luminance correlation. Visual judgement, rather than proximity or image similarity alone, determined permanent pairings.

## Confirmed same viewpoint

| Preferred camera | Duplicate / backup | View |
| --- | --- | --- |
| TMR 64 | fetch_141 | Pacific Paradise, Sunshine Motorway / David Low Way south |
| TMR 146 | fetch_124 | Beerburrum, Bruce Highway / Red Road south |
| TMR 167 | fetch_128 | Buderim, Sunshine Motorway / Dixon Road east |
| TMR 53 | fetch_136 | Maroochydore, Aerodrome Road north |
| TMR 68 | fetch_127 | Buddina, Nicklin Way / Lutana Street south |
| TMR 66 | fetch_138 | Maroochydore, Maroochydore Road / Hume Street west |
| TMR 54 | fetch_122 | Alexandra Parade / Parker Street south |
| TMR 67 | fetch_132 | Currimundi, Nicklin Way / Buderim Street north |
| TMR 70 | fetch_144 | Wurtulla, Nicklin Way / Piringa Street south |
| TMR 69 | fetch_126 | Bokarina, Nicklin Way / Main Drive north |
| TMR 113 | fetch_123 | Alexandra Headland, Mooloolaba Road / Sugar Road west |
| TMR 119 | fetch_133 | Currimundi, Nicklin Way / Gannawarra Street south |
| fetch_104 (Lockyer Valley) | fetch_55 (Somerset) | Glenore Grove, Lockyer Creek bridge |

Eleven of the TMR overlaps were already covered by exact-name rules and Alexandra Parade by the earlier explicit rule. The above records reserve confirmed TMR matches ahead of generic matching; IDs, labels and coordinates are checked. Glenore Grove now has a permanent same-view pairing; fetch_103 is a genuinely separate road approach. Existing Salt Gulley, Churchbank Weir and Warrill Creek rules are unchanged.

## Distinct viewpoints retained

Luscombe Bridge (fetch_215, fetch_216), Goodna Road (fetch_203, fetch_204), Teviot Road (fetch_211, fetch_212), Third Avenue (fetch_192, fetch_193), Netherby Road (three views), Guava Street (three), Subway Avenue (three), Burrum River, Lamington Bridge, Walls Camp Road, and the other inspected same-location views remain separate. The 68 other candidate comparisons did not justify a permanent merge.

## Limitations

Ten returned pictures explicitly displayed an unavailable/offline placeholder (eight SEQ, two TMR); two additional frames were essentially blank or black. No permanent duplicate relationship was inferred from those pictures; the two Dairy Creek cameras, for example, may recover as different views. Some other returned stills are stale, obscured or low-quality. The authenticated Queensland flood camera and Brisbane City Resilience layers could not be independently accessed in this public audit. Existing URL and photo-level deduplication remain active for all feeds. The audit is a snapshot, not evidence that all feeds are continuously operational. Temporary public snapshot contact sheets were kept in the workflow artifact rather than committed to the repository.
