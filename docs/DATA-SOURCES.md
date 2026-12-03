# Data sources and adapter assumptions

All configured URLs are in `config.js`. Service accessibility and schema must be checked in the deployment environment.

| Data | Source / assumption |
| --- | --- |
| Warning WMS | Organisation portal item titled `BoM Severe Weather Warning WMS APIM PRD`; thunderstorm `IDZ20006`, severe weather `IDZ20005`, flood warning/watch `IDZ20013` / `IDZ20016`. |
| Radar WMS | Item titled `BoM Radar WMS APIM PRD`; native layer `IDR00010`. Warning and radar retain separate registered definitions even if their underlying gateway is the same. |
| Storm tracking | Optional `IDZ20007_track` / `IDZ20007`; Warning + Radar export only, drawn above the radar. |
| LGAs | Queensland Administrative Boundaries MapServer layer 1. GeoJSON paging must finish; basic statewide coverage is checked before use. |
| Queensland locator | Mainland geometry from Geographical Features layer 90, with separate Foundation Data coast layer 55 and state border layer 5. LGA polygons are used for analysis, not the locator silhouette. |
| Outages | Separate `gowlettluke/qldpoweroutages` current-outage GeoJSON for map geometry and `provider_council_counts` in its run manifest for report figures. Map health requires fresh matching metadata, record counts and provider success. Council counts require their own fresh publisher/retrieval timestamps and complete reconciled provider totals. |
| Roads | Public QLDTraffic events GeoJSON. Major-road names are checked against Foundation Data layer 23 (Motorway/Highway). Full closures appear in report text; restrictions remain map information. |
| Cameras | QLDTraffic public webcams, State Road Information layer 4 fallback, and portal camera items (Feature Service, Map Service, Feature Collection or Web Map). `QLD Flood Cameras` is an alias for the `Web Cameras - LIVE` service; it contains council flood cameras shared through Guardian IMS/QIT Plus. BCC images use ArcGIS attachments. Preferred names are checked before alternatives; distinct ambiguous items require a source choice. Matching uses warning pixels rather than the padded map extent. |
| Districts | Signed-in item `District_Disaster_Management_Groups_DDMG_Boundary_Status_Url`, layer 0, `PROP_DD`. Optional to map/report generation. |
| Flood references | Public BoM National Flood Gauge Network warning/watch catchment layers, with verified bundled Queensland geometry when browser requests are blocked. The 27 October 2026 snapshot contains 148 warning catchments and 74 watch catchments. These are static reference boundaries, never active warning data. BoM `product_id` fields link current warning catchments to their warning product; names never determine membership. |
| Background | Esri World Topographic Map tiles. Credits are read from service metadata, with a fallback attribution. If unavailable, boundary context is labelled. |

Outage reports use the providers' own unplanned council customer counts, filtered to LGAs intersected by the warning. They do not claim that every affected customer lies under a warning pixel, or that the weather caused the outage. Each selected LGA appears once per provider; its provider-published count contributes once to the section total. There are no combined polygon-intersection rows or shared-count asterisks.

The upstream collector reads Energex's [emergency text council API](https://www.energex.com.au/api/outages-text/v1.0.ex/council?council=), reconciles its council sum with the summary endpoint, and rejects an update during collection. Ergon counts come from its [current text view](https://www.ergon.com.au/network/outages/outage-finder/outage-finder-text-view), summing council/event rows marked `UNPLN` or `FORCD`, excluding `PLN`. Cross-council events retain Ergon's published allocations. Its `hiddenDate` is the publisher update time.

The manifest's `provider_council_counts` schema version 1 must match its `generated_utc` snapshot. Both publisher and retrieval times must be within 45 minutes, with no more than five minutes of future clock skew. Complete successful entries have `scope: all_councils`, `outage_type: unplanned`, integer customer counts and a reconciled total. Council suffixes/renaming are matched against the current Queensland LGA catalogue (including Noosa, Sunshine Coast and Moreton Bay). Duplicate council names and malformed counts fail validation. An old manifest without this field cannot supply report counts; geometry/centroid estimates are never substituted. Failed sources are shown beside the report, not copied as fictitious no-impact statements.

A valid source can publish a positive count under `Unknown` or another unmatched council name. This does not invalidate its matched LGA rows. In warning-scoped reports, unmatched customer counts are excluded from the LGA total, identified in the copied text and flagged beside the report. If there are no matched impacts but positive unassigned counts, the section says coverage is incomplete rather than claiming no current outages. Zero-customer unmatched rows do not suppress verified empty sections. Statewide mode includes all provider customers, with `LGA not specified` for missing-name placeholders and labelled rows for other unmatched source names. Counts are never geographically allocated by inference.

Map footers include generation time and source credits. They omit missing observation/issue times. Camera PDFs distinguish verified capture timestamps from retrieval time and retain provider-hosted unavailable-camera images when successfully retrieved.

Infrastructure outage styling uses fixed customer-count bands: 0–99, 100–499, 500–999 and 1,000+, with neutral grey for unknown counts. This heat-style shading follows the supplied outage areas/points; it does not interpolate new affected areas or infer household locations. Number labels default to 100 customers and can be changed to all, 100, 250, 500 or 1,000 using the Outage labels control before generating maps. This is a display threshold, not an operational significance classification or a report filter. Full eligible outage counts continue into the report independently of the label setting.

## Camera schemas checked — 27 October 2026

The [QLD Flood Cameras item](https://www.arcgis.com/home/item.html?id=586b27c10999490eb4314fecfe322612) exposes the `Web Cameras - LIVE` service. Fields `Image_Url` through `Image_Url9` can contain separate views, and the first field may be empty. The adapter retains each distinct valid image URL. The source covers council cameras and is labelled **Queensland flood cameras**, rather than attributing every camera to TMR.

The official BrisbaneCityCouncil [BCC City Resilience cameras view](https://www.arcgis.com/home/item.html?id=f9d72710619f401da3c7bce598ce523f) has point locations and camera IDs, but no photograph URL field. Council's [published dashboard map](https://www.arcgis.com/home/item.html?id=76f042edeb4a463c846e1f8a0edc5996) resolves photographs using feature attachments. The adapter reads layer metadata, pages `queryAttachments` by feature object ID, and builds image links from the returned attachment IDs. Attachment IDs are never pinned and camera IDs are not converted into guessed image URLs. Registered URL parameters are retained. Connection checks fetch only metadata; photographs remain on request. `image_last_updated` and general edit dates are not treated as verified photo capture times.

The public metadata snapshot checked during this revision contained 13 BCC locations with 13 attachment image links and 501 Queensland locations with 595 image views. These are validation observations, not expected permanent counts. Runtime discovery continues through the signed-in portal; these public item IDs are documentation, not hard-coded source overrides.

Relevant primary SDK documentation:

- <https://developers.arcgis.com/javascript/latest/programming-patterns/>
- <https://developers.arcgis.com/javascript/latest/references/core/identity/OAuthInfo/>
- <https://developers.arcgis.com/javascript/latest/references/core/layers/WMSLayer/>
- <https://github.com/parallax/jsPDF>

No third-party imagery or live observations are bundled as operational data. `demo.html` uses fictional synthetic fixtures and marks its output accordingly.

Bundled catchment geometry is attributed to © Commonwealth of Australia (Bureau of Meteorology) 2025. `data/flood-references.json` records the official query endpoints, Queensland filter, retrieval time, feature counts and SHA-256 hashes. The source polygon geometry is retained at five decimal places without simplification; gzip only reduces transfer size. Both the live and bundled routes filter to Queensland catchments. Hash/count/shape validation failures are rejected. `scripts/refresh-flood-references.py` refreshes both complete datasets before replacing the local files. Connection checks and flood-name matching share the same loader so a successful check verifies the data actually used by the application.

## Registered WMS rendering

The recovered implementation description supplied on 27 October 2026 confirmed separate warning/radar items and the need to preserve each item's map URL, URL query parameters, custom/global and custom/layer parameters, WMS version, native names and native styles. It also identified an organisation Export Web Map fallback. It did not recover item IDs or complete source. This replacement reads the actual private item definitions at runtime rather than substituting the visible upstream gateway URL or embedding credentials in the repository.

`js/wms.js` builds each render independently from that registered definition. It preserves vendor parameters and replaces only the fields that select the requested image operation, extent, native names/styles and pixel size. Direct image access uses ArcGIS `esriRequest`; if unavailable, the portal-configured print task receives the registered WMS definition via POST. Print output is a transparent PNG containing only the selected WMS layer, without a basemap or page surround. Aspect-ratio expansion is explicitly cropped back to the requested extent so warning pixels remain aligned with LGA analysis. Synchronous and asynchronous Export Web Map tasks are supported. Errors identifying failed layers are rejected even if the service also supplies an output image. No generic sharing proxy is used.

The organisation's print server still needs access to the registered WMS configuration. Adding the fallback does not itself grant that access or prove live operation. Runtime configuration, request URLs and GP messages can contain sensitive parameters; they are not persisted or included in exported maps/reports or user-facing errors.

## Current flood warning selection

The [Queensland-published BoM Land Warnings RO item](https://www.arcgis.com/home/item.html?id=dc27bc1fbc0e46cfba2a63c5cd3a396a), owned by PublicSafetyQld_Data and attributed to BoM, provides current warning (layer 0) and watch (layer 1) records. Its published use is QFES/QDMA. `config.js` contains its public FeatureServer URL. Both metadata and Queensland feature queries are fetched afresh after sign-in; active records are not bundled or cached. A service edit heartbeat older than two hours, malformed dates, incomplete pagination or an unmatched current catchment stops selection loading.

`js/flood-notices.js` matches exact AACs to the public BoM reference `product_id`, grouping multiple current catchments under one warning. The newest UTC issue for that product replaces older retained areas. Cancelled/test/expired records are excluded; final warnings remain until expiry. The source stores `end_time_local` as local wall-clock epoch values: the ten-hour difference between its UTC and local start fields is verified and subtracted before checking expiry. Watch references have no product ID; catchments sharing the issuing office and UTC issue time form one watch selection. Separate issuances remain separate.

Selector titles are compact group labels, not reconstructed severity headlines. In particular, a mixed minor/moderate warning is not assigned one severity. The original BoM notice is linked alongside the selection. Explicit product/AAC aliases distinguish the Stanley River from the broader Upper Brisbane reference and Burnett's Boyne tributary from Gladstone's separate Boyne River.

Current source polygons supply all the selected catchments, including disconnected ones. Generation rechecks the notice revision before requesting its WMS image, intersects that image with the selected geometries and rejects a partial render missing any catchment. Maps, gauges, cameras and report LGAs use that combined footprint. Broad inactive reference parents cannot expand it. An empty notice feed permits statewide context only if the WMS also shows no warning/watch pixels. A mismatch requires a refresh. Existing river diagrams continue to use verified river-system topology.

## Flood display

Flood JPEGs retain the original WMS image. They skip the additional brown
`outlineCanvas` pass: tracing every edge in a colour-detection mask also traces
internal hatching and can turn fine source patterns into dense brown shading.
Storm and severe-weather rendering retain their existing outline. Basemap,
LGA/coast/state styling, road symbology, outage shading and label thresholds are
unchanged.

`IDZ20013_label` / `IDZ20016_label` are requested separately for the selected
warning/watch type. Their readable transparent image gets a white halo and is
drawn above the map overlays in both JPEGs. Blank/opaque substitutes are rejected.
Name footprints reserve space in the existing outage-number layout. None of the
label pixels enter warning detection, area selection, affected-LGA calculations
or report totals. If native labels are unavailable or blank at the requested
scale, names from the corresponding BoM reference catchments are placed only
where those catchments overlap actual detected warning pixels. This fallback
provides catchment names; it does not invent finer river-reach titles or imply
that an inactive reference polygon is a warning.

The flood legend is the source's image, selected for the same warning/watch
layer and native style. The registered GetLegendGraphic operation is tried
first, followed by the advertised `legendUrl` if provided. Both use the
authenticated SDK; registered request parameters are never copied to an
advertised endpoint. [Esri documents this WMS sublayer legend URL](https://developers.arcgis.com/javascript/latest/references/core/layers/support/WMSSublayer/#legendUrl).
An unreadable, blank or unavailable source legend produces an explicit notice
in the export and interface. The app never guesses severity meanings from pixel
colours or substitutes the old yellow warning swatch. Optional name/legend
failures do not turn an active flood area into a no-warning result.

## River gauges and graph images

The optional gauge source is the signed-in organisation's **BOM Flood Gauges
15min QFD DataShare** item, the point layer shown in the user's 4 November 2026
screenshots. The item title and layer number are configured; private service
URLs and credentials are not committed. The user-confirmed item ID
`1d05b9f286334868a2dd70079d963810` is loaded directly through the current portal
session. A manual gauge choice overrides this default and is remembered locally
under the organisation's portal URL; invalid saved IDs are ignored. Initial
gauge lookup/query failure gets one automatic retry, with an overall 60-second
connection-check deadline. The source control is prefilled with the selected
default, so rechecking does not require retyping the ID. Private data and
credentials are never persisted. A failed gauge check never blocks the two
existing map products or camera-only exports.

Service metadata, coded domains, field aliases and saved popup labels resolve
station names/IDs, heights, source classifications, trends and timestamps.
Numeric heights do not determine severity. Missing classifications/timestamps
stay unknown; timezone-free timestamp strings are not silently treated as AEST.
Gauge inclusion uses the selected snapshot's flood masks rather than entire
intersecting LGAs. Duplicate station records retain the latest observation;
distinct stations at the same location remain separate.

The user's attribute-table screenshots confirm these QFD fields (field aliases
are also supported):

| QFD field | App value |
| --- | --- |
| `StationNum` | Station identifier |
| `Name` | Gauge name |
| `Height` | Reported height, including valid negative readings |
| `Class` | Reported flood classification |
| `Tendency` | Reported trend |
| `Observation Time` | Observation timestamp |
| `FMETimestamp` | Layer processing/update timestamp |
| `URLChart` | Chart image URL, preferred over a popup's page link |
| `URLPage` | Station source page for report hyperlinks |

`No Classification` remains unknown; it does not mean no flooding. `ClassRank`
is not used to infer classification, including its observed `-999` value.

Graph links are read from graph/image fields, popup image media or HTML image
templates. Every recognised graph field is tried, so an unusable `URLChart`
cannot hide a valid alternative. Empty saved popup definitions do not hide
service metadata. Field substitutions preserve source station IDs, including leading
zeroes. Legacy HTTP image links use HTTPS on the same host. No BoM image paths,
thresholds, history or graphs are fabricated from current readings. Popup
Arcade expressions and native interactive charts are not evaluated into graphs;
those need a source image URL before they can be embedded. See Esri's
[popupInfo](https://developers.arcgis.com/web-map-specification/objects/popupInfo/)
and [image value](https://developers.arcgis.com/web-map-specification/objects/value/)
specifications.

When those sources supply no usable URL, `data/gauge-graph-links.json` provides
an independent public BoM lookup by exact `StationNum`, ignoring leading zeroes.
The collector follows all twelve Queensland river-height bulletins linked from
[BoM's rain and river index](https://www.bom.gov.au/qld/flood/rain_river.shtml),
then reads each published station plot page. It records only the matching PNG
explicitly embedded in that page; it never constructs a graph URL from a station
number. Different graphs for one station are excluded as ambiguous. Existing
layer/popup URLs take priority, and a failed lookup never removes a reading.
Each record keeps its public plot page and bulletin provenance. The reference
timestamp describes collection of links, not the age of any observation or image.
Run `python3 scripts/refresh-gauge-graph-links.py` to refresh it locally, or use
the **Refresh verified BoM graph links** GitHub workflow. The workflow also runs
when its collector changes; it requires no external relay or new credentials.

Only graph export retrieves image bodies. ArcGIS-hosted images use the current
SDK session; public image requests do not receive ArcGIS credentials. If a
public BoM PNG cannot be read because of a browser network/cross-origin error,
`js/graph-export.js` can render that image through the current portal's configured
Export Web Map task. The fallback accepts only HTTPS `bom.gov.au` / `www.bom.gov.au`
`/fwo/PRODUCT/PRODUCT.STATION.png` links without credentials, query strings or
fragments. It uses the supplied URL, not a guessed station path. Display-only
image loading reads the source dimensions; the print payload contains only the
public image and an anonymous point, with no station attributes or private
service URLs. Native aspect ratio is retained and blank print output is rejected.
Explicit readable HTTP refusals do not trigger this fallback. There is no
hard-coded public print service or arbitrary proxy.

Missing, blocked or unreadable graph images keep their station readings and an
explicit unavailable placeholder. A graph's retrieval time is distinct from both the
station observation time and the layer update time; retrieving a graph does not
establish that its plotted observations are current. Graph pages use a two-by-two
grid of four images, retaining each source image's aspect ratio and link. The
station index is a table of up to 20 gauges per page with station name/ID, height,
reported classification, trend and observation time. Reported major rows use
red text, moderate rows yellow and minor rows green; below-minor and unknown
categories remain neutral. Map and station-index links follow the page layout.

Age notices currently mark observations older than 120 minutes and layer updates
older than 45 minutes; both values are in `CONFIG.gauges`. These notices retain
the data and its reported classification. They are not the camera photograph
one-hour exclusion rule and do not declare the observation invalid. Gauges-only
PDFs remain available with no cameras and with missing graph images. In the
compact index, an asterisk flags old/unverified observation or feed-update times;
graph captions retain the separate observation, feed and retrieval timestamps.

Both HTML entry points use a shared release tag for the entry module and an
import map for the configuration, connection and PDF modules. This refreshes
those browser module URLs together; update that tag in both pages when making
another release of these modules. The source check validates their local assets,
including import-map targets and query-string versioned paths.

## Gauge ordering along rivers

`data/gauge-flow.json` is a static reference built from the public BoM
[National Flood Gauge Network station catalogue](https://hosting.wsapi.cloud.bom.gov.au/arcgis/rest/services/flood/National_Flood_Gauge_Network/FeatureServer/5)
with BoM's [Queensland river-height station directory](https://www.bom.gov.au/qld/flood/networks/section3.shtml)
and [Geofabric Surface Hydrology Network V3.3](https://services-ap1.arcgis.com/ypkPEy1AmwPKGNNv/arcgis/rest/services/Geofabric_Surface_Hydrology_Network/FeatureServer),
published openly by Geoscience Australia's Digital Atlas. The original BoM
Geofabric service is also recorded in the reference provenance. Attribution:
© Commonwealth of Australia (Bureau of Meteorology) 2022; Geofabric via Digital
Atlas of Australia, Geoscience Australia, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The supplementary [review file](../data/gauge-order-reviews.json) records
BoM station-order, survey and network-map evidence, the May 2026 service-level
specification, and the October 2024 Queensland provider station index.
Provider index attribution: © State of Queensland, 2024,
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
This reference establishes network relationships, not flood travel times or
real-time flow direction during tidal/overbank conditions.

The builder cross-references BoM station numbers to AWRC state IDs and
Geofabric gauging stations. Numeric AWRC aliases can differ in leading zeroes
and an absent suffix; conflicting non-empty suffixes are rejected. A unique
nearby network match is still required. Catalogue-to-
network positions must be within 1,500 m. Flagged source matches and ambiguous
alternatives are rejected. The directory's publication date (5 January 2022)
is recorded. Its river names and missing AWRC aliases are used only when the
BoM station ID agrees and its location is within 250 m of the current catalogue;
current AWRC aliases are never replaced. An exact site name can also match an
unflagged network gauge within 250 m when all compatible candidates identify
the same stream. This preserves headwater/tailwater names, rejects conflicting
explicit river names and does not override conflicting AWRC suffixes.

Other stations can match explicitly named river segments within 120 m.
Parenthesised watercourses, river-name prefixes and standalone creek/gully names
are recognised. Every plausible channel within that tolerance is retained;
a relationship is published only when every placement of both stations agrees.
This permits shared downstream connections after rejoining channels while
leaving the order between their separate branches unresolved.
Multipart or indeterminate-direction segments do not establish ordering.

Flow relationships follow `NextDownID` and the explicit alternate downstream
links in the Geofabric flow-split table. They do not sort by latitude, station
number, water height, catchment area or total upstream stream length. Linear
position on one segment respects its `FlowDir`; colocated/nearby stations within
50 m do not acquire an asserted relative order. Cyclic paths are excluded.
The build retains compact station-to-station relationships, not the national
stream geometry downloaded to derive them.

`scripts/gauge_order_reviews.py` merges reviewed links only when each BoM ID,
recorded catalogue location within 250 m, and catalogue basin still agree.
Survey AMTD is distance along the river from its outlet; it orders only the same
named watercourse and basin, never by height or gauge zero. Published-list links
need two existing, connected network anchors bracketing the interval. Map links
are explicit reviewed interpretations of the cited official networks and public
station locations. Missing or moved stations and unconfirmed anchors are skipped;
contradictory connections fail the rebuild.

Six documented equivalent-site pairs share external connections while retaining
separate station identities and observations. Their reviewed locations must be
within 250 m, with source-backed provider coordinates permitted to corroborate an
approximate catalogue point within 1 km. No relative order is assigned inside
such a pair. Dam headwater and tailwater instruments cannot be merged or reversed
by list position. The isolated Kilcoy instruments display **same river site**;
they remain in the map, index and graph pages without an invented flow arrow.
See [the review results](GAUGE-ORDER-REVIEWS.md) for source dates, corrections and
the remaining unresolved detention basin.

At runtime the selected live gauge must match a reference BoM station ID
(leading zeroes preserved for display) and lie within 1,000 m of its catalogue
location. River and basin grouping separates tributaries and duplicate river
names. Each displayed reach is a directed chain; gauges on incomparable branches
are not placed in a single implied flow sequence. All G numbers are assigned
after ordering and retained across the map, cards, index and four-up graph pages.
Source `Stream` and `Basin` fields are retained for unmatched gauges; numeric
`CatchmentID` is not a flow-direction field.

Unknown IDs, moved gauges, isolated incomparable reaches and missing/corrupt
reference data are labelled **Order unconfirmed**. Their readings, classifications
and graphs remain available. A singleton branch with an explicit upstream or
downstream connection to another selected gauge is confirmed, while its reach
remains separate. A multi-channel match without a confirmed connection to a
selected gauge remains unconfirmed. The source station list still uses the selected
flood mask; the reference never adds gauges from outside the selected area.
Reference loading is cancellable, starts only after a selected gauge list is
available and is cached in memory after validation. Its URL shares the flow
module's release tag so a new release refreshes the data and sorting together.

Refresh with `python3 scripts/refresh-gauge-flow.py`. Optional `--cache-dir` and
`--output` arguments support reproducible rebuilds; query pages are checkpointed
and restricted endpoints fail without requesting or bypassing credentials.
Where complete older V3.3 downloads are reused, their HydroID topology is checked
against the public Digital Atlas copy before combining sources. Commit the
resulting JSON with the application. Its legacy `retrievedUtc` field records the
bundle's rebuild time, including when cached downloads are used; it is not an
observation or source-freshness timestamp. It is separate from all gauge
observation, feed-update and graph-retrieval times. New connector downloads are
bounded to the reference extent with a quarter-degree margin; any unresolved
continuation beyond it remains a gap, never an assumed downstream connection.

`--offline` rebuilds from complete cached station, named-stream and flow-split
downloads plus the cached connector reaches. It makes no network requests and
combines directed paths in those files with the committed reviewed evidence.
Unresolved downstream continuations are counted in the JSON; they never create
an inferred connection. The shipped 5 November 2026 (AEST) rebuild contains 1,540
matched stations from a 1,945-station public catalogue, with one cyclic match
excluded and no unresolved continuation in the downloaded topology. The follow-up
review adds 67 locations to the preceding 1,473-station reference and retains all
15,058 of its downstream relationships; the current reference has 17,037.
Across the same 14 captured public warning areas, unconfirmed entries fall from
70 to one, with two Kilcoy instruments recognised as a shared river site. These
are public-reference counts, not a measured coverage rate for the private QFD
feed. Live gauges without a confident ID/location/path comparison remain marked
**Order unconfirmed**.
