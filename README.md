# Metil's iDrive 7 Apps

One MGU Store source for BMW head units running iDrive 7 (MGU/ID7).

> **Live Waze features require Waze open and visible on the main iDrive screen in Apple CarPlay.** This applies to Waze ETA, maneuvers, lane and fork guidance, and the optional Waze source in Speed Limit Romania, including when the outputs are on the HUD or instrument cluster. The cluster map alone cannot supply these readings. Built-in demos can be used without Waze.

## Install and update

1. Open **Sources** in MGU Store and add `metil31/idrive-apps`.
2. Select the **mgu-romania** branch and refresh the source.
3. Install or update only the apps you want. MGU Store resolves their declared tool dependencies. For HUD and cluster overlays, make [cluster-render](https://github.com/robertnisipeanu/idrive-apps) available in your sources.

The menus default to English. Select **Language → Romana** for Romanian without diacritics. Position controls move overlays in 10-pixel steps where provided. Move and resize each screen independently. Demos are for a stationary vehicle and stop when you leave their settings page, start moving, or reach the 90-second limit.

| App | Current version | Function |
| --- | --- | --- |
| **Metil's HUD Apps** | 0.6.1 | Turn signals, native CarPlay ETA, now-playing information, and the NAV and MAP keys opening CarPlay |
| **Waze ETA iOS** | 0.6.0 | Waze ETA, turns with an arrow that bends as you get closer, roundabout exit number, lane guidance and forks |
| **Speed Limit Romania** | 1.8.0 | Current and next speed limits, no overtaking, cameras and priority signs, with Waze preferred when confirmed |
| **Cluster Logo** | 0.8.4 | 73 adjustable BMW M-style badges, including custom M40e, Mișu and MHT Smecheroasa, with three silver tones, Shadowline, a light sweep, a glow and streaks in XtraBoost, and optional Christmas hat, snow and lights |
| **Drive Temps** | 0.3.0 | Temperatures while cold and again in red when too hot, plus a cold-engine icon on the cluster |
| **Seat Comfort** | 0.1.2 | Automatic front-seat heating at a cold start |
| **M1 M2 Buttons** | 0.2.0 | Plug-in hybrids: which driving modes the SPORT (M1) and HYBRID (M2) buttons go through, for example only XtraBoost and Sport Individual |
| **Nav Data Test** | 0.2.0 | Temporary: shows whether the phone's navigation app sends turns to the car. Reads only |
| **Waze CarPlay Reader** | 0.3.4 | Shared capture tool for Waze ETA iOS and the optional Speed Limit Romania source |

## Driving modes

Cluster Logo, Drive Temps, Metil's HUD Apps, Speed Limit Romania and Waze ETA iOS keep two layouts: **XtraBoost**, and **Comfort** for every other mode (Sport, Sport+, Comfort, Eco Pro, Adaptive, Hybrid and Electric). Each app's first page has these rows:

- **Settings for** chooses the layout the menu edits. While the menu is open, the HUD and cluster show that layout, so you can place items for Comfort while XtraBoost is on.
- **In Comfort** is **Same as XtraBoost**, **Own layout** or **Hidden**. Moving or resizing anything while Comfort is selected gives Comfort its own layout, starting from XtraBoost's.
- **After a change of mode, the cluster waits** before its items move to the other layout, because BMW's own display changes 0.7 to 1.2 s after the mode, another time at each press (filmed in an X3 30e). **Until then** they **fade out and back in** (to start with): out before the display begins to change, and back in their new place once it has settled. Or they stay in place, or disappear at once. **With the car** picks the moment for each of these; a fixed 0 to 3 seconds can be chosen too. Cluster Logo stays in place. Items on the HUD move at once.
- **Driving mode** shows the layout in use and the value the car reports for the mode.

Settings saved before driving-mode layouts existed became the XtraBoost layout, and Comfort starts as Same as XtraBoost.

On the HUD, these apps draw in the renderer's top layer class, so a theme that brings its own HUD in one driving mode does not cover them. They never use an exclusive layer or take the HUD from another app. If an item is still hidden, **Metil's HUD Apps** reports the reason in its HUD renderer row.

## Waze ETA iOS

Enable arrival and maneuvers independently for the windshield HUD and the full instrument cluster. The card can stay visible when you change the cluster view. Keep an active Waze route visible on the centre CarPlay screen. The reader samples approximately every four seconds and supports the tested 8:3 CarPlay layout. Use the built-in demos to position ETA, left and right turns, roundabouts, lanes and forks independently of Waze.

On the HUD, left and right turns and forks are an arrow lying on the road: straight from 400 m, bent halfway at 100 m and at its full angle from 30 m. **Arrow** switches back to the plain icon. Roundabouts and lane guidance keep their icons. The demos drive up to the turn.

Within the last 500 m a waving chequered flag with the distance takes the arrival's place, on the HUD and the cluster, and shows Arrived when the route ends there.

On the HUD the arrival and the flag have no background, only a thin dark edge round the letters that keeps the lines of a HUD map off them. Cluster ETA and maneuver cards use the dark, square label of the other apps with a soft drop shadow. Their backgrounds fit the guidance and let a little of the map colour show through. ETA renders to a 1080 × 192 texture at 4× scale and sends only the changed region when the label updates. The HUD and maneuver overlays use 3× textures. The reader schedules one capture at a time, only while an app requests data and the CarPlay capture gate permits it. Capture failures back off from 8 to 24 seconds. ETA-only mode skips maneuver OCR.

- For a fork, the recommended branch is white and the other branch is muted. A roundabout shows the exit number inside a small circle next to the distance.
- Experimental lane recognition looks for the lane row inside the full-screen Waze maneuver card. It can distinguish a recommended turn within a lane that also allows going straight. Unrecognized rows and rows without a distinguishable recommendation are omitted.
- ETA accepts two consistent readings with a small distance change. New maneuvers and lane rows require two matching readings. An isolated missed frame can briefly retain a confirmed turn, without retaining the missing lane row. Changing away from the centre CarPlay screen stops live readings. The last verified ETA can remain visible for up to two minutes from its last valid capture.

The capture reads the **centre display**. The separate cluster video can remain visible while iDrive shows an unrelated app, but on the tested configuration it contains the map and route only. Continuous off-screen access to the centre CarPlay guidance is still unverified on the vehicle. [Apple's instrument-cluster scene documentation](https://developer.apple.com/documentation/carplay/cptemplateapplicationinstrumentclusterscene) · [Maps on cluster's separate video pipeline](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/waze-on-cluster/README.md)

## Speed Limit Romania

The offline map provides speed limits and advance alerts for cameras, STOP and Give way. You can correct a particular road manually from the menu. The HUD speed sign can be as small as 40 px. The cluster overlay uses the iDrive 7 full panel (1920 × 720) with or without a map in the cluster. Use the movement controls to adjust the position in 10 px steps. While the panel is visible, iDrive can hide its stock cluster media widget. BMW display arbitration may temporarily hide the overlay during a vehicle warning. Priority signs briefly replace the speed sign in the same position. Their HUD and cluster switches are independent. Demos cover the speed sign, camera, STOP and Give way.

To try the experimental supplement, set Waze on the iPhone to always show the speed limit next to its speedometer. Waze has to be visible in CarPlay; a route is not needed. Then select one of the following options in **Speed Limit Romania → Waze speed limit**. [Waze speedometer settings](https://support.google.com/waze/answer/6386895/get-speed-limit-alerts?hl=en-GB)

- **Prefer Waze** is the default and is applied once during this upgrade. A confirmed Waze limit overrides a different offline value, including local corrections. The menu identifies when Waze is being shown or agrees with the offline limit.
- **Off** uses the offline map and local corrections.
- **When the offline limit is uncertain** accepts a confirmed Waze reading when the offline value is missing, inferred, conditional, variable or directionally uncertain.

Reading Waze requires the app visible on the main iDrive screen in Apple CarPlay, with a readable speed-limit sign. Two sign readings must agree. One unreadable capture in between does not reset them. When the tagged limit in the offline map changes, the app asks for a capture made after the change. The status row says why no Waze limit is available, for example when Waze is not on the screen. The app falls back to the offline result when Waze's reading expires or becomes unconfirmed. The source selection only affects the displayed limit.

See [data provenance and verification](projects/speed-limit/VERIFICARE.md) for the offline pack and the difference between source disagreement and a verified permanent correction. Follow the actual road signs.

**Show no overtaking** adds that sign under the speed limit on the HUD and beside it on the cluster. It comes from signs that Mapillary's images showed in 2022 or later and from roads tagged so in OpenStreetMap. It stays up to the end sign, the next junction with a larger road, a roundabout, or 1.5 km after the last sign seen. Where the stretch ends the sign turns grey, is struck through and goes. Roads without recent images show nothing. **Give way and STOP** come from OpenStreetMap and Mapillary; the entries of mapped roundabouts where neither has a sign get a give way sign by rule. Each display has its own switch for them. Check both with `node projects/speed-limit/kit/tools/test_speed_limit_signs.js`.

**Show the next limit ahead** adds a smaller sign above the current one with the distance, from 300 m. It follows the road in the offline map and appears only when the map has the next limit tagged and the way ahead is clear, so it stays hidden before forks and roundabouts. It is also hidden while Waze shows a different current limit from the map. Check it with `node projects/speed-limit/kit/tools/test_speed_limit_next.js`.

## Metil's HUD Apps

The native iDrive menu has separate pages for **Media**, **Turn signals**, **Native CarPlay ETA**, and **NAV and MAP keys**. The native ETA uses route estimates sent directly to iDrive by compatible navigation apps. Waze ETA iOS reads the visible Waze interface separately.

Media shows the current song and artist on the HUD, the full instrument cluster, or both, with independent position and size. Album art is optional and depends on the source. Both show the same picture, with only a faint breath of the cover's colour behind the text; the cluster adds a fine shadow under the letters. A thin line under the song takes the cover's colour and shows how much of it has played, when CarPlay sends the times. Titles too long for the card roll through once, rest and go again. When the song changes, the line runs empty, the old song leaves and the new one comes in. In XtraBoost the line turns to the three M colours. **Line and background in the cover's colour** switches both off. Enable **Show song and artist** in the Media page. If the old standalone Media HUD app is still installed, turn off its display before enabling the merged one. [Credits and licenses](projects/sound-drive/apps/hud_romania/NOTICE)

A short press of NAV or MAP on the controller opens CarPlay, on the app last used there, with or without a route. The BMW map may show for a moment first. Hold the key for the BMW map; a further option opens it when the key is pressed in CarPlay. Do not run it together with iDrive Buttons or Auto Drive Mode by shakhid, which do the same.

The turn signals fill from the tail to the tip, in step with the car's own lamps: the app listens for each flash and measures the time between them, and draws a little ahead because the picture needs about 0.13 s to reach the windscreen. **Arrows against the cluster** moves them up to 150 ms earlier or later. When the signal is cancelled, the arrow slides off to its side. The hazards are red and swell on both sides together, brightest while the lamps are on. In XtraBoost and every Sport mode a turn signal trails streaks in the M colours, with a switch of its own.

Turn signals and native ETA schedule updates for the next visible change. Media reads playback status from the BMW CarPlay media service and only runs the short artwork retry timer while an album cover is pending.

## Cluster Logo

Select an emblem from **BMW M**, **M Performance**, **Electric M**, or **Custom**. The catalog includes the standalone M, classic M models, M40i, M40d, M50 and M60 variants, and the custom M40e, Mișu and MHT Smecheroasa. Badge artwork is rendered at up to 4× resolution and downsampled to the selected size. Metal shading and a feathered shadow keep the badges readable over the cluster map. The satin-silver badges are drawn on the full 1920 × 720 cluster via `cluster-render`, with or without navigation or a cluster map. BMW display arbitration can temporarily hide the layer during vehicle warnings. When the full panel is active, iDrive may hide its stock cluster media widget.

Choose **Preview logo** while stationary in READY to position the selected badge. Use the four direction buttons for 10 px steps, the size slider for heights from 14 to 56 px, or **Default position** to move it back to the top center. **Preview everything** plays all that is switched on in turn, without driving: the logo building up, setting off, XtraBoost with a rising speed, leaving it, the turn signals on the lights and the glows of the other modes. Either preview ends when the vehicle moves, you leave the menu, or after 90 seconds. Enable **Show on cluster** to display the saved badge in READY. The live overlay starts switched off. [Badge references and credits](projects/sound-drive/apps/cluster_logo/NOTICE)

**Letters** picks one of three silver tones or Shadowline, dark letters with the stripes in colour. In XtraBoost any badge, with or without the Christmas decor, gets a glow that breathes slowly and speed streaks on its left side that grow longer and faster with the speed, on entry or all the time; **Letters in XtraBoost** can also turn it Shadowline. When the car is switched on the logo builds itself up once: the three stripes shoot up one after another, the letters follow from left to right and the shadow comes last (**Build the logo up at start**). On the first XtraBoost of a drive the light climbs the stripes and the glow catches fire from them to the right; on leaving XtraBoost the glow draws back from right to left. The glow is red, M blue or the three M colours from left to right. **Glow in Sport**, **in Comfort and Hybrid** and **in Electric** choose one for those modes too; they start switched off. **Strength of the effects** sets the glow, the streaks and the number of flakes. A band of light runs once over it when it appears and on going into XtraBoost. About every four minutes a light climbs through the coloured stripes. The Christmas hat, the snow and the lights each have a switch and stay as you leave them; **Christmas decor, all of it** turns them off and on together and keeps what you chose. The hat's tail swings every 8 to 14 seconds. The snow also lies on the letters; the flakes fall straight down at a standstill, drive by faster as the speed rises, and take on the colour of the glow beside them. While driving, the hat's tail and the string of lights sway in the same wind, and after a stop of at least ten seconds some snow blows off the letters as the car sets off. The lights blink amber on the side the car indicates, and about once a minute one lamp flickers; the lights come mixed, in the M colours, warm white or cold white.

## Drive Temps

Shows engine oil, coolant and gearbox oil as arcs in the M colours that fill up to the warm threshold, or as plain digits (**Look**). Choose a horizontal row or a vertical column independently for the HUD and cluster, and adjust each display's position and size in **Drive Temps**. **Once warm** is set separately for the HUD and the cluster: **Hide** removes each sensor for the rest of the current READY cycle after it reaches its configured threshold. The starting thresholds are 80 °C for oil and coolant and 60 °C for gearbox oil. These are adjustable display thresholds, not model-specific operating limits. **Keep** leaves the readings visible.

Gearbox oil is available on supported vehicles, from a changing BMW temperature signal or a read-only EGS query. Missing readings are omitted. The demos show all three sample readings while stationary. The cluster overlay uses the full panel independently of the map. [Temperature source reference](projects/sound-drive/apps/drive_temps/NOTICE)

Enable **Show cold engine icon** in **Cold engine indicator** to display a blue car and thermometer while the vehicle is in READY and engine oil is below its warm threshold. If oil temperature is unavailable, the indicator uses coolant and its configured threshold. The icon has separate position and size controls and a stationary demo.

With **Hide**, readings leave once warm. A reading comes back in red, with a short pulse, at 140 °C engine oil, 115 °C coolant or 120 °C gearbox oil, and leaves again 5 °C lower. The limits are adjustable estimates: no published values were found for this car, so they sit below the protection limits BMW documents for other models ([N54 engine](https://mbworld.org/forums/attachments/w211-amg/120980d1199122986-bmw-unveils-new-bi-turbo-v8-engine-pages-n54-engine-2.pdf), [hybrid gearbox](https://static.nhtsa.gov/odi/tsbs/2016/MC-10151357-9999.pdf)). The car's own warnings always come first. Alerts need the sensor and at least one display switched on.

## M1 M2 Buttons

Off until **I choose the buttons' modes** is ticked. M1 then goes between XtraBoost and Sport Individual; M2 stays as
the car does it until a list is chosen. Up to three modes for each button. Both pressed together go to Electric, and
back again; another mode can be chosen for that. Coming from another kind of mode, the car goes back to the last one
used of that kind, and the app keeps it when it is in the list.

The app cannot see the buttons, only the mode the car goes to. When a press lands on a mode that is not next in the
list, it asks the car for the right one, as the car's own switch does, so the skipped mode can show for a moment. A
mode chosen in the iDrive menu counts as a press too. It never asks while the car says it is not ready to drive, asks at
most three times for a press, and leaves the car where it is when it does not go there. **Try it** asks for a mode from
the menu; the rows above it show the car's state, the last request and the car's answer.

An X3 30e reports XtraBoost as `PHEV_SPORT_PLUS`, so that is what is asked for. If the button takes a car from Sport to
`BOOST` instead, the app keeps that name; **Learn XtraBoost again** forgets it.

## Nav Data Test

A temporary app for one drive. It reads BMW's guidance services and, while a route runs, asks one of them for the list of turns ahead (`queryContent`); it changes nothing. It logs how their data is laid out, with road names replaced by their length and positions left out, and shows the log as QR codes. Remove it afterwards.

## Seat Comfort

Select the front seats, heat level and outside-temperature threshold. The defaults are both front seats, level 2 and 8 °C. Enable automatic startup in the menu. The app tries once per selected seat, after the vehicle goes from off to READY while stationary and strictly below the threshold. The command has a three-minute duration. Turning the heating off manually will not trigger another start in the same cycle.

Experimental and specific to compatible BDC_G05 front heating. Seat-module checks are repeated at least 20 seconds apart before activation. The app reports the result in its menu. Rear heating and ventilation are unavailable in this version. [Heating Comfort reference](https://github.com/NamelsMissing/mgu-apps/tree/main/apps/g21_wheelheat)

## Build and verify

Use the corresponding iDrive app kit in `projects/sound-drive` or `projects/speed-limit` and the OAP SDK expected by that kit. From the project directory, build with `python kit/tools/build.py <app-id>`. The app IDs are `cluster_logo`, `drive_temps`, `hud_romania`, `waze_eta_ro`, `speed_limit` and `scaune_calde_ro`. MGU Store uses [mgu-repo.json](mgu-repo.json) to locate the build and its dependencies.

Run `node projects/sound-drive/kit/tools/test_cluster_logo.js` to verify the badge catalog, rendering and controls without the vehicle.

Run `node projects/sound-drive/kit/tools/test_waze_eta_ro.js`, `node projects/speed-limit/kit/tools/test_speed_limit_ro.js` and `node projects/speed-limit/kit/tools/test_speed_limit_outputs.js` from the repository root for the primary regressions. The 0.3.0 reader was also replayed locally with 30, 80 and 130 km/h references, both fork directions (one mirrored), a full lane row and a partial lane row. Some public references use different screen dimensions. Their relevant crops were replayed within the known test layout, so this validates the glyphs rather than full-layout compatibility on the vehicle. [80 km/h](https://s1.cdn.autoevolution.com/images/news-gallery-860x/my-5-waze-settings-for-perfect-navigation-on-the-daily-commute-thumbnail_3.jpg) · [130 km/h and a fork, figure 6](https://rosap.ntl.bts.gov/view/dot/94253/dot_94253_DS1.pdf) · [Complete lane row](https://s1.cdn.autoevolution.com/images/news/google-brings-key-google-maps-feature-to-waze-on-android-auto-and-carplay-143166_1.jpg) · [Partial lane row](https://www.waze.com/discuss/t/lane-guidance-partially-displayed/281868)

New capture features have been tested locally and still need confirmation on the vehicle.

## Sources and licenses

- **Speed Limit Romania** is GPL-3.0-or-later, with preserved MIT notices. [Upstream](https://github.com/hexlay/idrive7-custom-apps) · [Romanian base](https://github.com/metil31/idrive7-speed-limit-romania/tree/77b05b0d6bf6aebda431770fd37e3dd2b7ecca1d) · [GPL](projects/speed-limit/LICENSE) · [MIT](projects/speed-limit/LICENSE.MIT) · [Sign artwork notice](projects/speed-limit/apps/speed_limit/NOTICE)
- Sign locations detected by [Mapillary](https://www.mapillary.com/) are included in [junctions-data.js](projects/speed-limit/apps/speed_limit/junctions-data.js) and [no-overtaking.pack](projects/speed-limit/apps/speed_limit/no-overtaking.pack), published under the ODbL as [Mapillary allows for derived metadata](https://help.mapillary.com/hc/en-us/articles/115001777705).
- The offline pack uses [OpenStreetMap data](https://www.openstreetmap.org/copyright), licensed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), from [Geofabrik's Romania extract](https://download.geofabrik.de/europe/romania.html). See [the compiled pack](projects/speed-limit/apps/speed_limit/romania.pack), [generator](projects/speed-limit/kit/tools/pack_sli.py), and [documented local limits](projects/speed-limit/kit/tools/romania-local-limits.json).
- **Sound Drive** and **Sound Drive Audio** remain archived in source. [Upstream](https://github.com/Nico1003/sound-drive/tree/b7901d9abc2f69464def12278c81bb8023379224) · [Romanian version](https://github.com/metil31/sound-drive-ro/tree/b42cd42e7407222bb2c723b74c0e4df31a24f87f) · [MIT license](projects/sound-drive/LICENSE)
- Font licenses ship with their atlases under each project's `kit/runtime/fonts` and `kit/localization/fonts`. Individual app notices are included in the corresponding app directories.

Independent community project for compatible BMW vehicles.
