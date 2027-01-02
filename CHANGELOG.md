# Changelog

## [0.25.0](https://github.com/VirtueMe/forestboys/compare/v0.24.0...v0.25.0) (2027-01-02)


### Features

* **activity:** admin endpoint for the activity report, with filters and the entity list ([#199](https://github.com/VirtueMe/forestboys/issues/199)) ([a9284bc](https://github.com/VirtueMe/forestboys/commit/a9284bcd8444c59c0eb37c8e9aa01a5d80335363))
* **activity:** count :Change rows per Norwegian day, kind and action ([#199](https://github.com/VirtueMe/forestboys/issues/199)) ([9d628d9](https://github.com/VirtueMe/forestboys/commit/9d628d9dffd8ef54186d2a84c6cd92216200c98f))
* **admin:** create and delete pages through the working copy ([911657e](https://github.com/VirtueMe/forestboys/commit/911657e69061a30c2974e95d6f4eb47dfcf44b41)), refs [#611](https://github.com/VirtueMe/forestboys/issues/611)
* **admin:** find people by their working-copy name ([#543](https://github.com/VirtueMe/forestboys/issues/543)) ([954a7ab](https://github.com/VirtueMe/forestboys/commit/954a7abe671fa1892f550d6e6b2a678c07dc5b6b))
* **admin:** group the analysis runs by outline ([1f26507](https://github.com/VirtueMe/forestboys/commit/1f265076174dcee397b4543057964eb979a28d8e)), refs [#618](https://github.com/VirtueMe/forestboys/issues/618)
* **admin:** keep a history of each page, with compare and restore ([09e26f1](https://github.com/VirtueMe/forestboys/commit/09e26f15d3890915343e9cc573c12bcf2bad22be))
* **admin:** link searched people to an outline ([#556](https://github.com/VirtueMe/forestboys/issues/556)) ([dd46911](https://github.com/VirtueMe/forestboys/commit/dd469113f3244bb0bed01a1bcf6707eb1529409d))
* **admin:** link to the edit and history tabs with #edit and #history ([a000827](https://github.com/VirtueMe/forestboys/commit/a0008274611bb1a9e3c5055f607cc88e9e3f4bd0)), refs [#640](https://github.com/VirtueMe/forestboys/issues/640)
* **admin:** list the analysis runs ([ef347bf](https://github.com/VirtueMe/forestboys/commit/ef347bfead7de348a89f9cd1925358c847787532)), refs [#338](https://github.com/VirtueMe/forestboys/issues/338)
* **admin:** save equipment pairings to the working copy ([500b2bf](https://github.com/VirtueMe/forestboys/commit/500b2bf94fa4e0e871151f75adc564ce37a20f60)), refs [#626](https://github.com/VirtueMe/forestboys/issues/626)
* **admin:** save incident edits to a working copy ([7fdd16c](https://github.com/VirtueMe/forestboys/commit/7fdd16c1535c2137edfbfdad5915ec8447498d15)), refs [#610](https://github.com/VirtueMe/forestboys/issues/610)
* **admin:** save operation edits to a working copy ([52b3c94](https://github.com/VirtueMe/forestboys/commit/52b3c94cc7fb27457c722cd00a0f510d0512fdcc)), refs [#584](https://github.com/VirtueMe/forestboys/issues/584)
* **admin:** save organization edits to a working copy ([1256870](https://github.com/VirtueMe/forestboys/commit/12568700cdfa95153291e59df25166cb85ea54ef))
* **admin:** save outline edits to a working copy ([67143c1](https://github.com/VirtueMe/forestboys/commit/67143c1dd98bde6c9e36b772e45850116b1bc3b7))
* **admin:** save transport and equipment fields to a working copy ([13dc8ef](https://github.com/VirtueMe/forestboys/commit/13dc8efa9ee0535132c1d20514d91b841ac756a7)), refs [#626](https://github.com/VirtueMe/forestboys/issues/626)
* **admin:** save transport crew to the working copy ([a999eb5](https://github.com/VirtueMe/forestboys/commit/a999eb59ed42aa5aaf360b1c7312d5db34a92f4d)), refs [#626](https://github.com/VirtueMe/forestboys/issues/626)
* **admin:** say that the page cards are edited in Sanity ([#535](https://github.com/VirtueMe/forestboys/issues/535)) ([60d8f3b](https://github.com/VirtueMe/forestboys/commit/60d8f3b09d2dafb50a07401d97f8374ea7e9bf4c))
* **admin:** search names and description texts ([#555](https://github.com/VirtueMe/forestboys/issues/555)) ([9b4a039](https://github.com/VirtueMe/forestboys/commit/9b4a0390b6e5009655f40cddd83c4a653de12d96))
* **admin:** show Utkast/Publisert under the page title ([9ffbdeb](https://github.com/VirtueMe/forestboys/commit/9ffbdebf1ba647388dd3babd6218e9d0a832a77c)), refs [#522](https://github.com/VirtueMe/forestboys/issues/522)
* **admin:** show working-copy names in the person lists ([#543](https://github.com/VirtueMe/forestboys/issues/543)) ([9bff4a4](https://github.com/VirtueMe/forestboys/commit/9bff4a4362deebcaafe8ce3d89a80878876024e1))
* **admin:** show working-copy names on linked pages ([#543](https://github.com/VirtueMe/forestboys/issues/543)) ([cc56c16](https://github.com/VirtueMe/forestboys/commit/cc56c16b39ee2967723ac65d98c72e299b371739))
* **admin:** the activity page, counts per type and day with filters in the URL ([#199](https://github.com/VirtueMe/forestboys/issues/199)) ([f099ba2](https://github.com/VirtueMe/forestboys/commit/f099ba2023b4eb5c5c6dc365e68d2d16ab9ff8af))
* **ci:** run the page sync in the daily job ([#535](https://github.com/VirtueMe/forestboys/issues/535)) ([5980c5d](https://github.com/VirtueMe/forestboys/commit/5980c5d5d204c67a20e2429c0956734634db3896))
* **crew:** check a crew role against the transport's kind ([bbc0c26](https://github.com/VirtueMe/forestboys/commit/bbc0c26c1d4cfe6cebe38523d846e72a6951fa15)), refs [#458](https://github.com/VirtueMe/forestboys/issues/458)
* **data:** entity facade writes a Change record in the same transaction ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([bb870cf](https://github.com/VirtueMe/forestboys/commit/bb870cf65e9faecfb21821d5a9dc831beff384cf))
* **data:** give every page a permanent id ([#545](https://github.com/VirtueMe/forestboys/issues/545)) ([f730b09](https://github.com/VirtueMe/forestboys/commit/f730b09628371f4657b92858b9f47057b35f4442))
* **editor:** a new entity made in the editor starts as a draft ([#513](https://github.com/VirtueMe/forestboys/issues/513)) ([820290d](https://github.com/VirtueMe/forestboys/commit/820290d65362687c0ed8cef115f59a60f4a92658))
* **editor:** a tick box on «Slett for godt» deletes the photos nothing else uses ([#524](https://github.com/VirtueMe/forestboys/issues/524)) ([f5efc20](https://github.com/VirtueMe/forestboys/commit/f5efc20d1868581de16de99f533e9541f87d47e0))
* **editor:** delete an entity into a restorable trash in R2, with an admin page ([#519](https://github.com/VirtueMe/forestboys/issues/519)) ([c5477db](https://github.com/VirtueMe/forestboys/commit/c5477dbfff4d34a6942b97f25472ed051559a916))
* **editor:** duplicate an entity as a draft; kept-alive lists read again after a write ([#375](https://github.com/VirtueMe/forestboys/issues/375)) ([dcc81b3](https://github.com/VirtueMe/forestboys/commit/dcc81b34078e1b8d7cfede8ab1ca754865dcc991))
* **editor:** filter the lists by status: all, drafts or published ([#373](https://github.com/VirtueMe/forestboys/issues/373)) ([e233b84](https://github.com/VirtueMe/forestboys/commit/e233b8460ca492ab01255dadf2ac877f87815dfb))
* **editor:** operation, incident and organization relation endpoints write through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([e5bcbaa](https://github.com/VirtueMe/forestboys/commit/e5bcbaadcb726401684c39eb99260ff85c292422))
* **editor:** publish and unpublish buttons, and drafts marked in lists ([#373](https://github.com/VirtueMe/forestboys/issues/373)) ([4882aea](https://github.com/VirtueMe/forestboys/commit/4882aea2530356c1da9200aec41308e9888fb488))
* **editor:** relation lists, stays, crew, names and edge notes write through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([b62cc3f](https://github.com/VirtueMe/forestboys/commit/b62cc3f8a697924ac19a8a76f211c40d084dc04b))
* **editor:** state, trash, restore, copy, rename and photos write through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([dc29b54](https://github.com/VirtueMe/forestboys/commit/dc29b5405ac2d82d20353ee85a2c2a2ea00b2697))
* **editor:** the other kinds' editors write through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([b424e1e](https://github.com/VirtueMe/forestboys/commit/b424e1edf486508635c0b79adff81edccc7b3825))
* **editor:** the person editor writes through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([084f784](https://github.com/VirtueMe/forestboys/commit/084f784503bf7a01949c5f6361271766413e2b7e))
* **links:** delete one of two links from the dead-link list ([09f02ae](https://github.com/VirtueMe/forestboys/commit/09f02ae73c1b000c1127d5f61938e536ebec3e36)), refs [#557](https://github.com/VirtueMe/forestboys/issues/557)
* **migrations:** set published on every entity ([#372](https://github.com/VirtueMe/forestboys/issues/372)) ([95d2cd6](https://github.com/VirtueMe/forestboys/commit/95d2cd6674df5323a90c021b80d5537321c48ea0))
* **person:** let a working copy hold what the Person editors save ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([00d021c](https://github.com/VirtueMe/forestboys/commit/00d021ca6c4123e85c6f0ed487cfb391302a3fed))
* **person:** mark unpublished changes and undo them one at a time ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([e5d081e](https://github.com/VirtueMe/forestboys/commit/e5d081ebb7dede47a2043844755319c47ba932f2))
* **person:** rename a person's address when the changes are published ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([4046453](https://github.com/VirtueMe/forestboys/commit/404645333168b9a0a48bcb7a92cd4c8a05a6dde3))
* **person:** save Person fields and descriptions to a working copy ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([aefa358](https://github.com/VirtueMe/forestboys/commit/aefa358a2b9ba08c62f1626745729bb1f6790bff))
* **person:** save relations, ranks, stays and notes to the working copy ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([d862f7d](https://github.com/VirtueMe/forestboys/commit/d862f7d6c3f459dc9bcfc35a040b71e087520840))
* **person:** start a new or duplicated page as a stub and a working copy ([#542](https://github.com/VirtueMe/forestboys/issues/542)) ([981cd79](https://github.com/VirtueMe/forestboys/commit/981cd796fcdb7eb62c914e62ffc70863333b89c3))
* **place:** editors save to the working copy ([a978f9b](https://github.com/VirtueMe/forestboys/commit/a978f9b4d426389ec96652713f70c6ed23e31571)), refs [#585](https://github.com/VirtueMe/forestboys/issues/585)
* **proposals:** a bundle creates drafts and cannot set the state ([#372](https://github.com/VirtueMe/forestboys/issues/372)) ([1447558](https://github.com/VirtueMe/forestboys/commit/14475584b5bd51532f6e8798260787a90307b29a))
* **proposals:** an accepted bundle logs one Change per entity through the entity facade ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([43d9267](https://github.com/VirtueMe/forestboys/commit/43d92674ce97bb13e880f08a416003f091a37cf9))
* **proposals:** record every analysis run ([fe293e0](https://github.com/VirtueMe/forestboys/commit/fe293e04cb9510ee402063e3c197fe63d8d84e25)), refs [#338](https://github.com/VirtueMe/forestboys/issues/338)
* **proposals:** replay a recorded analysis run ([43f304f](https://github.com/VirtueMe/forestboys/commit/43f304fcb783974ab1ef7b25200a0965ee3c0ab9)), refs [#338](https://github.com/VirtueMe/forestboys/issues/338)
* **queries:** lists, registries and start-up caches read by name ([#381](https://github.com/VirtueMe/forestboys/issues/381)) ([2758ba5](https://github.com/VirtueMe/forestboys/commit/2758ba5bd60f3726a4ffed365f016f7849962f7c))
* **queries:** location, station and outline pages read by name ([#380](https://github.com/VirtueMe/forestboys/issues/380)) ([5a1d7e6](https://github.com/VirtueMe/forestboys/commit/5a1d7e6761d22481df49541b02aa127540fbff41))
* **queries:** POST /api/neo4j/read runs a named query ([#377](https://github.com/VirtueMe/forestboys/issues/377)) ([acb6f09](https://github.com/VirtueMe/forestboys/commit/acb6f09549ec3c68c7ed16ba65b667480d24fe64))
* **queries:** registry helpers for named queries ([#377](https://github.com/VirtueMe/forestboys/issues/377)) ([ec62259](https://github.com/VirtueMe/forestboys/commit/ec6225904d686e6c7e05d0d173fa043616f4e336))
* **queries:** scalar editors, pickers and admin views read by name ([#384](https://github.com/VirtueMe/forestboys/issues/384)) ([32189d3](https://github.com/VirtueMe/forestboys/commit/32189d3bea1aa8d6e88725c0f11367498bd13d7e))
* **queries:** source and article queries, readQuery, composables moved ([#377](https://github.com/VirtueMe/forestboys/issues/377)) ([eb18806](https://github.com/VirtueMe/forestboys/commit/eb188067b33344773e8ea50e4a04daae3041de53))
* **queries:** the editor relation strategies read by name ([#383](https://github.com/VirtueMe/forestboys/issues/383)) ([c369a07](https://github.com/VirtueMe/forestboys/commit/c369a074e5ad014ea6b3505792e2f2f4f00291fe))
* **sitemap:** drafts stay out of the list of pages, and publishing rebuilds it ([#374](https://github.com/VirtueMe/forestboys/issues/374)) ([623bca3](https://github.com/VirtueMe/forestboys/commit/623bca32dc3cb7557d63ae711a451eef3cf8bed1))
* **slug:** rename any page from its editor ([#287](https://github.com/VirtueMe/forestboys/issues/287)) ([7973478](https://github.com/VirtueMe/forestboys/commit/797347879a23e04c8960366c8f75776eca0daab4))
* **slug:** rename endpoints for every kind of page ([#287](https://github.com/VirtueMe/forestboys/issues/287)) ([44389d4](https://github.com/VirtueMe/forestboys/commit/44389d44fe84a38f3c3d7db16295041cdd190a96))
* **slug:** units have an address that can be renamed ([#287](https://github.com/VirtueMe/forestboys/issues/287)) ([0532e48](https://github.com/VirtueMe/forestboys/commit/0532e48f2aefca41d9f9c6b47a05ae89e320f9d6))
* **sources:** «Om kilden» on the pages that cite a source ([#13](https://github.com/VirtueMe/forestboys/issues/13), [#179](https://github.com/VirtueMe/forestboys/issues/179)) ([29397d5](https://github.com/VirtueMe/forestboys/commit/29397d55e4f94e55ab5717f28f8f02c0b0769e8c))
* **sources:** a page for one source at /source/&lt;id&gt; ([#179](https://github.com/VirtueMe/forestboys/issues/179)) ([008c894](https://github.com/VirtueMe/forestboys/commit/008c894039d53203326dcee34d526fe85d2bf708))
* **sync:** drop a person's unpublished edits when a sync changes them ([#541](https://github.com/VirtueMe/forestboys/issues/541)) ([4851c2d](https://github.com/VirtueMe/forestboys/commit/4851c2d5456f5f4532e518ba27b9d70f3c61ef05))
* **sync:** Sanity is master in every sync ([#548](https://github.com/VirtueMe/forestboys/issues/548)) ([8185943](https://github.com/VirtueMe/forestboys/commit/81859435367eff158e74e0d351f8bc22ed8140c7))
* **sync:** the home and about cards follow Sanity ([#535](https://github.com/VirtueMe/forestboys/issues/535)) ([56ddf33](https://github.com/VirtueMe/forestboys/commit/56ddf33430360e7b8aa2b56ef3575e81cea8c730))
* **sync:** the sync creates entities as published and keeps their state ([#372](https://github.com/VirtueMe/forestboys/issues/372)) ([34bf4a6](https://github.com/VirtueMe/forestboys/commit/34bf4a638503f92fe5aacff4dcfb3319af1e8c81))
* **transport:** list the crew of the events a vessel was used in ([7fce970](https://github.com/VirtueMe/forestboys/commit/7fce9702c3a6a27eed3fcc206aa5003fa4a648d2)), refs [#463](https://github.com/VirtueMe/forestboys/issues/463)
* **unit:** editors save to the working copy ([38e3523](https://github.com/VirtueMe/forestboys/commit/38e35237fc9a0fa09770a64c11a41bab23b93727))
* **unit:** events show a district's waiting name ([5157100](https://github.com/VirtueMe/forestboys/commit/5157100f571f270f58235afe4ad1364af9320e06))
* **working:** an R2 store for working copies ([#538](https://github.com/VirtueMe/forestboys/issues/538)) ([eb2d2f8](https://github.com/VirtueMe/forestboys/commit/eb2d2f894037dc9f53255f7c1ed3372caed82e81))
* **working:** working copies refer to pages by id ([#545](https://github.com/VirtueMe/forestboys/issues/545)) ([c605c52](https://github.com/VirtueMe/forestboys/commit/c605c52cb8d08a08399baa0ac53f720db8718bba))


### Bug fixes

* **activity:** a filter narrows what is read; the page owns addresses and the end of the period ([#199](https://github.com/VirtueMe/forestboys/issues/199)) ([56bb8a5](https://github.com/VirtueMe/forestboys/commit/56bb8a5bd4d37c5e1393a389f1030811ffb836a3))
* **admin:** close crew role and source gaps found in review ([a249b0e](https://github.com/VirtueMe/forestboys/commit/a249b0ed462c9bb9bf07ec418791545039ce3792)), refs [#626](https://github.com/VirtueMe/forestboys/issues/626)
* **admin:** date a page's first version as its content is ([40a1c11](https://github.com/VirtueMe/forestboys/commit/40a1c11a079cb95fe3cbd472902485cd669ee0ae)), refs [#639](https://github.com/VirtueMe/forestboys/issues/639)
* **admin:** do not pull the reader back after a late publish ([ec3b748](https://github.com/VirtueMe/forestboys/commit/ec3b748404d455b7c44535821c9eb469720a3bdf))
* **admin:** ignore a late answer meant for the page just left ([fa86c8f](https://github.com/VirtueMe/forestboys/commit/fa86c8f0eda39dcc62c7657255c76f8f5ad59b46))
* **admin:** keep unsaved event edits across a tab switch ([6601feb](https://github.com/VirtueMe/forestboys/commit/6601feb7d658ce8778bdd4ed904d02bb91b6e49d)), refs [#609](https://github.com/VirtueMe/forestboys/issues/609)
* **admin:** tell an outdated page to reload ([ef3ab30](https://github.com/VirtueMe/forestboys/commit/ef3ab3073a0a5170227c86f2a3e7b0e7ec0229e7)), refs [#595](https://github.com/VirtueMe/forestboys/issues/595)
* **auth:** a direct login's bearer token goes with every named read ([#373](https://github.com/VirtueMe/forestboys/issues/373)) ([173df07](https://github.com/VirtueMe/forestboys/commit/173df079eb708f4758a8d393dcb7b9def6b09986))
* **bundles:** keep custom metadata when pulling bundles ([5835d82](https://github.com/VirtueMe/forestboys/commit/5835d82c89f41fc0f78776686e958f35670b1b7d)), refs [#453](https://github.com/VirtueMe/forestboys/issues/453)
* **detail:** a failed load on event and outline pages is not «ikke funnet» ([#530](https://github.com/VirtueMe/forestboys/issues/530)) ([92ccc83](https://github.com/VirtueMe/forestboys/commit/92ccc8377ad7d54036befd449550a38199f49142))
* **detail:** a load that threw says «kunne ikke laste», with a retry; ikke funnet stays for a missing page ([#514](https://github.com/VirtueMe/forestboys/issues/514)) ([d24eee1](https://github.com/VirtueMe/forestboys/commit/d24eee17caea779f3631c7cc212522c7e9157a04))
* **detail:** load returns what failed; an overtaken load writes nothing ([#514](https://github.com/VirtueMe/forestboys/issues/514)) ([db256f7](https://github.com/VirtueMe/forestboys/commit/db256f7eacde288611acb1cab3038988d5f6b720))
* **detail:** no editing, and no «ingen lenker», from a part that failed to load ([#514](https://github.com/VirtueMe/forestboys/issues/514)) ([bf68f6a](https://github.com/VirtueMe/forestboys/commit/bf68f6ac464ce0d0a5c9bc2029d6cc5261631a9d))
* **detail:** the entity query decides ikke funnet; a failing relation list is named, not fatal ([#514](https://github.com/VirtueMe/forestboys/issues/514)) ([3aa0271](https://github.com/VirtueMe/forestboys/commit/3aa0271e87bbcaf36f90ee3c63528832c24dbd48))
* **infra:** cap bundle-event streams in the worker ([7e6496c](https://github.com/VirtueMe/forestboys/commit/7e6496cd7c24b6b13ada736ce6b67ebaccbf695a)), refs [#245](https://github.com/VirtueMe/forestboys/issues/245)
* **links:** report words that carry two links as one finding ([dec8b2b](https://github.com/VirtueMe/forestboys/commit/dec8b2b566c98766243d10837b35a1c9fc2dafe9)), refs [#554](https://github.com/VirtueMe/forestboys/issues/554)
* **map:** list the people in the location and station drawer ([6e3b82e](https://github.com/VirtueMe/forestboys/commit/6e3b82eb78333be60e61795f64ad0aa1452aaabb)), refs [#570](https://github.com/VirtueMe/forestboys/issues/570)
* **map:** make filter chips readable on any data colour ([e588104](https://github.com/VirtueMe/forestboys/commit/e588104711649b9b63891add532e08806b7714de)), refs [#246](https://github.com/VirtueMe/forestboys/issues/246)
* **map:** show description and photos in the location and station drawer ([5d46a22](https://github.com/VirtueMe/forestboys/commit/5d46a227785302b2f57621d713b05bfcc5f940cf)), refs [#562](https://github.com/VirtueMe/forestboys/issues/562)
* **map:** the mobile drawer rests at peek, half or full and is dragged by its handle ([#197](https://github.com/VirtueMe/forestboys/issues/197)) ([d5e4aa0](https://github.com/VirtueMe/forestboys/commit/d5e4aa01e528eab7745187fe79d353f67af86821))
* navigate description links with the router ([a516597](https://github.com/VirtueMe/forestboys/commit/a516597f3e41655cd5b69362b941c667952641ca))
* **outlines:** list the people in their order and let an editor move them ([a82d95d](https://github.com/VirtueMe/forestboys/commit/a82d95d7433d5e56675d38ae2fbb4c0eafff55dc)), refs [#635](https://github.com/VirtueMe/forestboys/issues/635)
* **person:** correct what a review found in the working copy ([#539](https://github.com/VirtueMe/forestboys/issues/539)) ([317507b](https://github.com/VirtueMe/forestboys/commit/317507b0923cb445b96e2c3b2f5d6f8cc55671b1))
* **person:** show the outlines that mention a person ([52d4ef2](https://github.com/VirtueMe/forestboys/commit/52d4ef2ac665580763890aa871d0254304648fe3)), refs [#552](https://github.com/VirtueMe/forestboys/issues/552)
* **sources:** the source page lists every page that cites it ([#179](https://github.com/VirtueMe/forestboys/issues/179)) ([39c72bd](https://github.com/VirtueMe/forestboys/commit/39c72bd681e9c1c927e7450f9d63195c72166b98))
* **sync:** bring in Kompani Linge from Sanity ([2a29822](https://github.com/VirtueMe/forestboys/commit/2a29822ce8700c184daf98fea14dc6a7b5df4dd7)), refs [#577](https://github.com/VirtueMe/forestboys/issues/577)
* **sync:** carry who was at a location or station from Sanity ([#553](https://github.com/VirtueMe/forestboys/issues/553)) ([d07505a](https://github.com/VirtueMe/forestboys/commit/d07505a2e68b9a3b6001f5a41ecfc291b2c0aec0))
* **sync:** delete what Sanity has deleted ([56fa9e4](https://github.com/VirtueMe/forestboys/commit/56fa9e4d4e108ae9bd8115af035970588aa9e949)), refs [#571](https://github.com/VirtueMe/forestboys/issues/571)
* **sync:** keep Sanity's order of the people on an outline ([cfddd9d](https://github.com/VirtueMe/forestboys/commit/cfddd9d766e3adf8292de7226eb6eedb6b1b9e8d)), refs [#635](https://github.com/VirtueMe/forestboys/issues/635)
* **sync:** sync the Linge members outline like the others ([51c2ec0](https://github.com/VirtueMe/forestboys/commit/51c2ec053a32c8a1d0120aa3ab0fb8cd5cc94208)), refs [#574](https://github.com/VirtueMe/forestboys/issues/574)
* **sync:** the page sync runs even when an earlier sync failed ([#535](https://github.com/VirtueMe/forestboys/issues/535)) ([9c1f3a3](https://github.com/VirtueMe/forestboys/commit/9c1f3a3a7c02506e8145565c58b11b94416e8b6f))
* **tests:** relation test counts the 14th picker query ([#526](https://github.com/VirtueMe/forestboys/issues/526)) ([41daff3](https://github.com/VirtueMe/forestboys/commit/41daff3055bd7596ca176df98f4c3d3b63fe1e03))


### Refactoring

* **admin:** share the detail pages' working-copy wiring ([936d262](https://github.com/VirtueMe/forestboys/commit/936d2621ac6d8255bbdc4d7a2788911b6e92054f)), refs [#601](https://github.com/VirtueMe/forestboys/issues/601)
* **queries:** event, transport and equipment pages read by name ([ab216a5](https://github.com/VirtueMe/forestboys/commit/ab216a538d398befab32089919f985378ffa12ad)), refs [#379](https://github.com/VirtueMe/forestboys/issues/379)
* **queries:** person, unit and organization pages read by name ([c4e5676](https://github.com/VirtueMe/forestboys/commit/c4e5676c2ca65c9ea85d4fb860643334dcc4d46c)), refs [#378](https://github.com/VirtueMe/forestboys/issues/378)
* **queries:** remove the free-form neo4j endpoint ([#382](https://github.com/VirtueMe/forestboys/issues/382)) ([56a941c](https://github.com/VirtueMe/forestboys/commit/56a941c2a57b2a337247de0054be49e7198c5b3f))
* **queries:** the slug resolver, the alias redirect and the event preview read by name ([#507](https://github.com/VirtueMe/forestboys/issues/507)) ([bceaee4](https://github.com/VirtueMe/forestboys/commit/bceaee419c8907dd5039a463beef1e8d598dc9c3))
* **slug:** one question for whether a page may be renamed ([#287](https://github.com/VirtueMe/forestboys/issues/287)) ([a07bddc](https://github.com/VirtueMe/forestboys/commit/a07bddcba93feccd1a15c977b2ff75d44efd6a1a))
* **working:** a working copy's kind is a fixed set of names ([#538](https://github.com/VirtueMe/forestboys/issues/538)) ([093125d](https://github.com/VirtueMe/forestboys/commit/093125d8a61e7605745a4a35bd82c15d052ee075))


### Documentation

* decide the analysis loop's open questions ([9d30237](https://github.com/VirtueMe/forestboys/commit/9d3023710cb9b2bdab18e8718514194e61ad3b6a)), refs [#351](https://github.com/VirtueMe/forestboys/issues/351)
* **queries:** design named queries, the server owns the browser's reads ([#377](https://github.com/VirtueMe/forestboys/issues/377)) ([79743db](https://github.com/VirtueMe/forestboys/commit/79743db33379b0bcd23b17de175befa8edc90b98))
* **queries:** how to add a named query, read path in AGENTS.md ([#377](https://github.com/VirtueMe/forestboys/issues/377)) ([58194a3](https://github.com/VirtueMe/forestboys/commit/58194a36fbea9b1b3cd939263ea27f85f93fdff2))
* **schema:** a relation to a draft is not shown to visitors ([#372](https://github.com/VirtueMe/forestboys/issues/372)) ([415dfdc](https://github.com/VirtueMe/forestboys/commit/415dfdc194233a80b2917005edba8b51e64d4d76))
* **schema:** publication state, who may publish ([#372](https://github.com/VirtueMe/forestboys/issues/372)) ([e3c5983](https://github.com/VirtueMe/forestboys/commit/e3c598369017778db1e99f9cba2153a327ef95cf))
* **schema:** the Change node and the one door every entity write goes through ([#198](https://github.com/VirtueMe/forestboys/issues/198)) ([be6a4e5](https://github.com/VirtueMe/forestboys/commit/be6a4e52d4aa84fbbfbcf6aeec9666aded09a06a))

## [0.24.0](https://github.com/VirtueMe/forestboys/compare/v0.23.0...v0.24.0) (2026-11-29)


### Features

* **admin:** show an event's proposed links in the preview ([3e31697](https://github.com/VirtueMe/forestboys/commit/3e31697dc691893b4cba12678ff047c23dd02542))
* **bundles:** link Balder passengers to confirmed persons ([d998515](https://github.com/VirtueMe/forestboys/commit/d998515e1cd1dcbf192cb3fc4ee298669a0b9de7)), closes [#470](https://github.com/VirtueMe/forestboys/issues/470)
* **bundles:** make a review bundle of one Balder transport day ([d1131ad](https://github.com/VirtueMe/forestboys/commit/d1131ad085943ed53c7c7037f047ccd88cf80428))
* **bundles:** make one bundle of all Balder leg 1 days ([02a3c41](https://github.com/VirtueMe/forestboys/commit/02a3c4130b478a64e89b03ed81d0aa9fe5717bae)), closes [#471](https://github.com/VirtueMe/forestboys/issues/471)
* **event:** assign crew per transport, with roles ([3021acb](https://github.com/VirtueMe/forestboys/commit/3021acbee3a0eb232f6f357f15a0c13e931d39a7))


### Bug fixes

* **admin:** refuse an accept that would drop a link to nothing ([3325ab0](https://github.com/VirtueMe/forestboys/commit/3325ab0b6f1e952f3ac03efcfe419be38b246029))
* **bundles:** suggest fewer false Balder matches ([038cfec](https://github.com/VirtueMe/forestboys/commit/038cfece240833a510df321efb4ec8933872206c)), closes [#477](https://github.com/VirtueMe/forestboys/issues/477)

## [0.23.0](https://github.com/VirtueMe/forestboys/compare/v0.22.0...v0.23.0) (2026-11-26)


### Features

* **admin:** link from an entity's proposal tab to its bundle ([f955e76](https://github.com/VirtueMe/forestboys/commit/f955e769744fd61866845a1af6516a1339ff6dad))
* **admin:** rename an outline's slug in the editor ([0ffad83](https://github.com/VirtueMe/forestboys/commit/0ffad832f5e175d1ada78b4fd1649daa6054995d)), closes [#456](https://github.com/VirtueMe/forestboys/issues/456)
* **editor:** Alt+↓ and Alt+↑ expand and compact relation lists ([b7bb28d](https://github.com/VirtueMe/forestboys/commit/b7bb28da15ad42665afc9bccbd5e8772645692e5)), closes [#436](https://github.com/VirtueMe/forestboys/issues/436)
* **editor:** ask before leaving a page with unsaved sections ([b55820e](https://github.com/VirtueMe/forestboys/commit/b55820e0608f2588656add5a8dec9810c74a2870))
* **editor:** one save row that the scalar editors report to ([b985250](https://github.com/VirtueMe/forestboys/commit/b9852508b6655889beeb8f03f672aa2299f5a3fe))
* **editor:** rank and station-name editors report to the save row ([de0d3aa](https://github.com/VirtueMe/forestboys/commit/de0d3aadb0e507494b76b65edb88341f5e974cde))
* **editor:** relation lists report to the save row ([52f691d](https://github.com/VirtueMe/forestboys/commit/52f691d5a735c6bf94e5ee45f8622b803258ff5c))
* **editor:** the description editor reports to the save row ([01c0b58](https://github.com/VirtueMe/forestboys/commit/01c0b58791f1be1349e629a459ac64bf38e06342))
* **events:** admins get a «+ Ny» button on the events page ([51b3221](https://github.com/VirtueMe/forestboys/commit/51b3221a39451bbb9c4ac299258bc9b19355e497)), closes [#432](https://github.com/VirtueMe/forestboys/issues/432)
* **images:** copy the Sanity photos to our bucket ([033f631](https://github.com/VirtueMe/forestboys/commit/033f63148d9681a053f16d5ec6de9c2c593b9d81))
* **images:** editors add, move, caption and remove photos on any entity ([137f40d](https://github.com/VirtueMe/forestboys/commit/137f40dbd72640421190faec5d4e4c1b7a13b833)), closes [#414](https://github.com/VirtueMe/forestboys/issues/414)
* **images:** let scripts store photos through the door over S3 ([1b3ecba](https://github.com/VirtueMe/forestboys/commit/1b3ecbafc3527fd45d12ef81760a1e12ba5fc4a6))
* **images:** the card image upload goes through the shared door ([e60da36](https://github.com/VirtueMe/forestboys/commit/e60da36173763e7021fb213e489e8235c234ab14)), closes [#410](https://github.com/VirtueMe/forestboys/issues/410) [#404](https://github.com/VirtueMe/forestboys/issues/404)
* **images:** the copied-list manifest ([0b7ab96](https://github.com/VirtueMe/forestboys/commit/0b7ab9609101111d08c23d88777185b0200eb358))
* **images:** the nightly sync copies new Sanity photos to our bucket ([0e00fe8](https://github.com/VirtueMe/forestboys/commit/0e00fe86624f2870d068fb1c07df318d3c1e12f1))
* **images:** the storage door and the /images size rule ([40a362b](https://github.com/VirtueMe/forestboys/commit/40a362b7529d4955335c33f483cf0a1c039fd018))
* **outlines:** admins create an outline from «+ Ny… → Informasjon» ([c0eda23](https://github.com/VirtueMe/forestboys/commit/c0eda239cb910331fa63bd72118dfe87b7ea860a)), closes [#433](https://github.com/VirtueMe/forestboys/issues/433)
* **sync:** sync transport galleries from Sanity ([663342b](https://github.com/VirtueMe/forestboys/commit/663342bc1e50fffaead9ba28d1c2037d6e5c2b5d)), closes [#420](https://github.com/VirtueMe/forestboys/issues/420)
* **transport:** edit crew with role and dates on the Transport page ([4a8369a](https://github.com/VirtueMe/forestboys/commit/4a8369a9f6a00a732f320f6cbd08f97d8e3e0076)), closes [#446](https://github.com/VirtueMe/forestboys/issues/446)


### Bug fixes

* **admin:** keep the proposal panel on screen on phones ([909a018](https://github.com/VirtueMe/forestboys/commit/909a018e7e6507f9a5cb35d311c79bccf1e4f90f))
* **design:** one scrollbar on pages in edit mode ([d0153ea](https://github.com/VirtueMe/forestboys/commit/d0153eafcd62ef61b3055060b63bfbede2554dfb)), closes [#441](https://github.com/VirtueMe/forestboys/issues/441)
* **editor:** «Lagre alt» picks up typing the editor has not reported yet ([ebee6b2](https://github.com/VirtueMe/forestboys/commit/ebee6b2b28dcfbc727f997d5ce299f704d98be04))
* **editor:** a failed section is unsaved again once it is edited ([d7a8133](https://github.com/VirtueMe/forestboys/commit/d7a8133e8822f1c6906d0c4f6e79e26064fc347c))
* **images:** compare PNG masters by stored pixels, and say why cjxl failed ([acad08e](https://github.com/VirtueMe/forestboys/commit/acad08ef8c3389e7e93ce0d748b07e6c0a327cb9))
* **images:** read R2's weak etag as the strong one ([e25624e](https://github.com/VirtueMe/forestboys/commit/e25624ecdf8ff546157a5c5f428f70046aeb9316))
* **images:** the sync recognises a Sanity photo after the backfill moved its url ([359f03b](https://github.com/VirtueMe/forestboys/commit/359f03bd45000d5b64a14554da2632fa21d87947))
* **sync:** rewrite every event field from Sanity, so a graph edit cannot block the sync ([ddd43e1](https://github.com/VirtueMe/forestboys/commit/ddd43e1f5122d97b4e21cfc4b630b3b59af61ea5)), closes [#422](https://github.com/VirtueMe/forestboys/issues/422)
* **transport:** import RoleLabel so crew roles render ([bb64d6c](https://github.com/VirtueMe/forestboys/commit/bb64d6c71356f68c9e9bf32cc912266247d3764f))


### Refactoring

* **images:** the browser reads photo urls only, Sanity's image config is gone ([8a39c52](https://github.com/VirtueMe/forestboys/commit/8a39c5234c4390fee1769be8d901daee3efd296a)), closes [#411](https://github.com/VirtueMe/forestboys/issues/411) [#406](https://github.com/VirtueMe/forestboys/issues/406)


### Documentation

* **design:** the save row ([5c65e6e](https://github.com/VirtueMe/forestboys/commit/5c65e6e8664245447ac9f5b9a6296e57c8a11cce))

## [0.22.0](https://github.com/VirtueMe/forestboys/compare/v0.21.1...v0.22.0) (2026-11-05)


### Features

* **editor:** a long relation list is a scroll view of its first 10 rows ([a10192b](https://github.com/VirtueMe/forestboys/commit/a10192be3ac183f28f32e55d8c54fe05f193acc3))
* **editor:** add and remove the people of an outline in edit mode ([f2d431a](https://github.com/VirtueMe/forestboys/commit/f2d431a9723c6087414c5bb4fc400b053e058c6f)), closes [#389](https://github.com/VirtueMe/forestboys/issues/389)
* **editor:** save the people an outline mentions ([bdd21fd](https://github.com/VirtueMe/forestboys/commit/bdd21fd22a4a6d003cf9e7064568bc854c9476bf))
* **events:** the transport of an event keeps an order the editor sets ([e4211c2](https://github.com/VirtueMe/forestboys/commit/e4211c2e4f728ea1513c41d6c78cd4676b4e6d75))


### Bug fixes

* **admin:** the card image upload works, and is tested ([23ee312](https://github.com/VirtueMe/forestboys/commit/23ee312b468947c1d9c15295042777b9d0cb0ea0)), closes [#402](https://github.com/VirtueMe/forestboys/issues/402)
* **events:** list the people on the /events panel in the order set by the editor ([63c69fb](https://github.com/VirtueMe/forestboys/commit/63c69fb44f5120c7d8ae5eb99217dae06f07f138))
* **events:** read the event preview only from the graph, drop the Sanity event fetch ([af8a84f](https://github.com/VirtueMe/forestboys/commit/af8a84f38d1e82a653fb6de544ff07be28b3b122)), closes [#357](https://github.com/VirtueMe/forestboys/issues/357)
* **sync:** number the people of a new event in the order Sanity gives ([8d73d62](https://github.com/VirtueMe/forestboys/commit/8d73d62dfb41d37faaf2f34350562ca1c1181280)), closes [#399](https://github.com/VirtueMe/forestboys/issues/399)

## [0.21.1](https://github.com/VirtueMe/forestboys/compare/v0.21.0...v0.21.1) (2026-11-04)


### Bug fixes

* **sync:** accept a Sanity deletion that holds the slug a survivor is renamed to ([f7ec3ef](https://github.com/VirtueMe/forestboys/commit/f7ec3ef50d8d7089c0d725c149d597b54eb0f9e9))

## [0.21.0](https://github.com/VirtueMe/forestboys/compare/v0.20.0...v0.21.0) (2026-10-27)


### Features

* **editor:** order the units of an organisation, the members of a unit and a course ([32d0ded](https://github.com/VirtueMe/forestboys/commit/32d0ded1505c63778ce0d0c5996fee0e1505ffd4)), closes [#355](https://github.com/VirtueMe/forestboys/issues/355)
* **editor:** the add button of a relation list is under the list ([dea5268](https://github.com/VirtueMe/forestboys/commit/dea52688f4768df11b1e56f2ccdaa0545b4ece6c)), closes [#358](https://github.com/VirtueMe/forestboys/issues/358)
* **editor:** the add-section button is under the sections ([bf3bc68](https://github.com/VirtueMe/forestboys/commit/bf3bc683b3ccbb187b63b6e07a8be183b23ceb20)), closes [#360](https://github.com/VirtueMe/forestboys/issues/360)
* **events:** the people of an event keep an order the editor sets ([04f4930](https://github.com/VirtueMe/forestboys/commit/04f49306b81f87509e0367a84197248a3f9a6096)), closes [#355](https://github.com/VirtueMe/forestboys/issues/355)


### Bug fixes

* **editor:** add and show the transport an event used ([0f69a5a](https://github.com/VirtueMe/forestboys/commit/0f69a5aba90b00ed978390ed123d1b1c708caf57)), closes [#356](https://github.com/VirtueMe/forestboys/issues/356)

## [0.20.0](https://github.com/VirtueMe/forestboys/compare/v0.19.0...v0.20.0) (2026-10-21)


### Features

* **design:** tables, boxes and fixed-width blocks are not held to the reading limit ([5b3f059](https://github.com/VirtueMe/forestboys/commit/5b3f059afe57feac25ebde3f3995d9f321333cc3)), closes [#330](https://github.com/VirtueMe/forestboys/issues/330)
* **editor:** paste a table as a table ([09f1134](https://github.com/VirtueMe/forestboys/commit/09f11346ccb84f1da0662f8dc26d262db50dd6f1)), closes [#328](https://github.com/VirtueMe/forestboys/issues/328)
* **editor:** turn selected lines into a table ([95c7cab](https://github.com/VirtueMe/forestboys/commit/95c7cabf052c4382cbcaec6376c6def9f2eabe7d)), closes [#328](https://github.com/VirtueMe/forestboys/issues/328)
* **editor:** turn word wrap off or on for a table ([705a787](https://github.com/VirtueMe/forestboys/commit/705a787cf166fb07e10449fabb7941ab91189c16)), closes [#331](https://github.com/VirtueMe/forestboys/issues/331)


### Bug fixes

* **editor:** the full window is as wide as the section, not 960px ([028e6af](https://github.com/VirtueMe/forestboys/commit/028e6af8891b116976d52ab8ce2405d658b9dbf6)), closes [#332](https://github.com/VirtueMe/forestboys/issues/332)


### Documentation

* add the self-evolving archive vision ([d071f83](https://github.com/VirtueMe/forestboys/commit/d071f8349e4e55d9c89aec1badcc4104636538a3)), closes [#337](https://github.com/VirtueMe/forestboys/issues/337)

## [0.19.0](https://github.com/VirtueMe/forestboys/compare/v0.18.1...v0.19.0) (2026-10-20)


### Features

* **editor:** the box is the fixed-width block, and the table is one split button ([90782de](https://github.com/VirtueMe/forestboys/commit/90782de4e0d8adc16f562defe24a023e59e3d95f)), closes [#325](https://github.com/VirtueMe/forestboys/issues/325)

## [0.18.1](https://github.com/VirtueMe/forestboys/compare/v0.18.0...v0.18.1) (2026-10-19)


### Bug fixes

* **outlines:** the outline page shows the images and the links the graph has ([f6a71f8](https://github.com/VirtueMe/forestboys/commit/f6a71f8c648a095fcf7613ab444a1628a3c4a4e8)), closes [#321](https://github.com/VirtueMe/forestboys/issues/321)

## [0.18.0](https://github.com/VirtueMe/forestboys/compare/v0.17.0...v0.18.0) (2026-10-19)


### Features

* **descriptions:** archive references are linked inside boxes and tables ([005e769](https://github.com/VirtueMe/forestboys/commit/005e769f38f68541d923bcccb85d1ebfbc4dc18c))
* **descriptions:** draw a box and a table container on the page and in text ([c294ee8](https://github.com/VirtueMe/forestboys/commit/c294ee8aee304457827724689f3e39fad2431b9c)), closes [#313](https://github.com/VirtueMe/forestboys/issues/313)
* **descriptions:** lists in boxes and table cells are numbered on their own ([959397b](https://github.com/VirtueMe/forestboys/commit/959397b3940a68312f835f666a101e20c221076b))
* **descriptions:** the block check reads inside boxes and tables ([5aa2e75](https://github.com/VirtueMe/forestboys/commit/5aa2e75c2ca7548fbcf043eb432d9a7c303e9204))
* **descriptions:** the heading check reads inside boxes and flags headings in table cells ([5e7a550](https://github.com/VirtueMe/forestboys/commit/5e7a550f52d3273a52515d84748eb58f235533a8))
* **descriptions:** the link check and slug rename reach links inside boxes and tables ([e631081](https://github.com/VirtueMe/forestboys/commit/e63108109869375672369759895e519d2a2b1a04))
* **editor:** a panel for the options of a table: frame, and rules between rows and columns ([40fdc5a](https://github.com/VirtueMe/forestboys/commit/40fdc5a00aadbf5d3f540b881c1ed61a7056fc05))
* **editor:** insert a box and a table, with cells that take no headings ([45dd3cb](https://github.com/VirtueMe/forestboys/commit/45dd3cb87fb3f0b50f79ee3d04c7f2bb384c505e))
* **editor:** Tab, Shift+Tab and Enter move through a table, and Backspace stays inside a cell ([b6995f9](https://github.com/VirtueMe/forestboys/commit/b6995f99cd11740c2a5e702e2c2293a8117b452c))
* **editor:** table tools for rows, columns and deleting, and wrapping blocks in a box or taking one apart ([a8ce821](https://github.com/VirtueMe/forestboys/commit/a8ce821bae3eb8d6fe5feba45bfb34a5da84a48b))
* **proposals:** bundles treat a box or a table as one block ([45ec32d](https://github.com/VirtueMe/forestboys/commit/45ec32d8f0d2796a931cd03b024090b8ae3b3ecc)), closes [#315](https://github.com/VirtueMe/forestboys/issues/315)
* **sync:** a description with a box or a table is not empty ([c04fbb4](https://github.com/VirtueMe/forestboys/commit/c04fbb4184bb4f886038696029814343221367d2)), closes [#314](https://github.com/VirtueMe/forestboys/issues/314)


### Bug fixes

* **descriptions:** tables scroll sideways instead of wrapping ([b2824db](https://github.com/VirtueMe/forestboys/commit/b2824dbafde219c0bee18f22b4011513ee63ea9c)), closes [#309](https://github.com/VirtueMe/forestboys/issues/309)


### Refactoring

* **descriptions:** one walk over the blocks of a description, containers included ([6d83f01](https://github.com/VirtueMe/forestboys/commit/6d83f01831034b07d3b62335d0d08b6360b6b959))


### Documentation

* **editor:** the box and the table in the editor, and a save check through DescriptionEditor ([4598cea](https://github.com/VirtueMe/forestboys/commit/4598cea3c612fc1dadadc06aa79a694e42ed5f18))

## [0.17.0](https://github.com/VirtueMe/forestboys/compare/v0.16.0...v0.17.0) (2026-10-17)


### Features

* **stations:** airfield as a station category, and a script that fills it ([862fbfa](https://github.com/VirtueMe/forestboys/commit/862fbfa62ff645f4d98f8ef074b1980f876d846c)), closes [#303](https://github.com/VirtueMe/forestboys/issues/303)
* **sync:** sync links of transports, locations and stations from Sanity ([b3ea886](https://github.com/VirtueMe/forestboys/commit/b3ea8868864b6704b3cf6c142e8f8a4036fa4731))
* **sync:** sync locations from Sanity: new nodes, name, coordinates, gallery and slug ([8179e75](https://github.com/VirtueMe/forestboys/commit/8179e75ac000d0e1c7874e886a1999e71e8de6ec)), closes [#296](https://github.com/VirtueMe/forestboys/issues/296)
* **sync:** sync organizations and districts from Sanity ([793e9bb](https://github.com/VirtueMe/forestboys/commit/793e9bb16dffbaf6c60fb3affde5024cdb498f75))
* **sync:** sync outlines from Sanity ([ed8022b](https://github.com/VirtueMe/forestboys/commit/ed8022b1c6dea7768d0aef47d40ca48210499c8d))
* **sync:** sync stations from Sanity: new nodes, name, coordinates, type, gallery and slug ([a796dc3](https://github.com/VirtueMe/forestboys/commit/a796dc349ffaca91ab2c53d30d436dd0cc639ca9)), closes [#297](https://github.com/VirtueMe/forestboys/issues/297)


### Documentation

* **sync:** record that home, about and partners are in the graph ([28f5014](https://github.com/VirtueMe/forestboys/commit/28f50144382fcfd43d3b55a8ff7ddbbefb9b04fb))

## [0.16.0](https://github.com/VirtueMe/forestboys/compare/v0.15.0...v0.16.0) (2026-10-16)


### Features

* **lists:** show a long list in a scrolling box, with a toggle for all of it ([c89114c](https://github.com/VirtueMe/forestboys/commit/c89114cf651086be8d3a1d5606d44ff02acff3b3)), closes [#292](https://github.com/VirtueMe/forestboys/issues/292)
* **relations:** line the chips of a relation list up in a column after the names ([5979e66](https://github.com/VirtueMe/forestboys/commit/5979e660049951a23c4a7c8309d7f23a63a98960)), closes [#291](https://github.com/VirtueMe/forestboys/issues/291)

## [0.15.0](https://github.com/VirtueMe/forestboys/compare/v0.14.0...v0.15.0) (2026-10-16)


### Features

* **map:** start the location map as wide as the text, with cinema mode and full screen ([22aaea9](https://github.com/VirtueMe/forestboys/commit/22aaea95565fe60c5fbf5cfa502f95af93bc2a51)), closes [#288](https://github.com/VirtueMe/forestboys/issues/288)

## [0.14.0](https://github.com/VirtueMe/forestboys/compare/v0.13.0...v0.14.0) (2026-10-16)


### Features

* **events:** show each event's date and sort the lists on entity pages by date ([6b4fde3](https://github.com/VirtueMe/forestboys/commit/6b4fde3c706bdb6b1a5be4940b3e5c226901ae40)), closes [#284](https://github.com/VirtueMe/forestboys/issues/284)

## [0.13.0](https://github.com/VirtueMe/forestboys/compare/v0.12.1...v0.13.0) (2026-10-16)


### Features

* **editor:** a table is a block style the editor sets ([370fb3e](https://github.com/VirtueMe/forestboys/commit/370fb3e24c8d873935ad02540aa4dfb4008ed5f0))
* **proposals:** one record per entity and bundle, so every bundle that touches an entity is visible ([8d056da](https://github.com/VirtueMe/forestboys/commit/8d056dad1d891a79bf5021ff002015a757dd504a)), closes [#273](https://github.com/VirtueMe/forestboys/issues/273)
* **scripts:** cut the ANCC minutes into sections, one per numbered item ([a1c13db](https://github.com/VirtueMe/forestboys/commit/a1c13db1f58fd6b225151fa2bdce1a6ee3315977))
* **scripts:** migrate tab-guessed tables to preformatted, and keep them through the sync ([287f188](https://github.com/VirtueMe/forestboys/commit/287f1881edfc1aa8085b64844c8a4530cfeef100))


### Bug fixes

* **proposals:** drop the old entity indexes in steps a Worker can take ([26a48bd](https://github.com/VirtueMe/forestboys/commit/26a48bdeb41f996af48b8684b573d102077dd77f))
* **sync:** leave a description alone once it is split into sections ([51776af](https://github.com/VirtueMe/forestboys/commit/51776af2704a2526f471e4272f17818cc6a42970))
* **sync:** try the Aura connection again when it is dropped ([db0e00b](https://github.com/VirtueMe/forestboys/commit/db0e00bd2a7995a3ccc36b0cbc855ee3cb7273a6)), closes [#282](https://github.com/VirtueMe/forestboys/issues/282)


### Refactoring

* **renderer:** a tab in a paragraph is just a tab ([9cdaebc](https://github.com/VirtueMe/forestboys/commit/9cdaebced573e0f88d17a91245ee2697235dc78b))

## [0.12.1](https://github.com/VirtueMe/forestboys/compare/v0.12.0...v0.12.1) (2026-10-13)


### Bug fixes

* **descriptions:** keep tab-bearing prose out of the table block ([fcc1cde](https://github.com/VirtueMe/forestboys/commit/fcc1cdea7e38be56cd03381f9b4cf1ffeb7c2804))

## [0.12.0](https://github.com/VirtueMe/forestboys/compare/v0.11.0...v0.12.0) (2026-10-13)


### Features

* **quality:** list descriptions with broken block structure ([9097bd3](https://github.com/VirtueMe/forestboys/commit/9097bd302b211046bdb562f279a7a286b0adf3ff))


### Bug fixes

* **editor:** move the Portable Text editor to 8, with node registrations ([882912d](https://github.com/VirtueMe/forestboys/commit/882912d7dd2390e7884fdbbe2b0b36b03500d2bf))

## [0.11.0](https://github.com/VirtueMe/forestboys/compare/v0.10.1...v0.11.0) (2026-10-13)


### Features

* **slugs:** ask before a slug is changed and show what is rewritten ([ea4d16a](https://github.com/VirtueMe/forestboys/commit/ea4d16a95f3598027e33b4db6a2e0a94d1b3a67a))
* **slugs:** keep a renamed page's old slug as an alias and rewrite links to it ([ed690ac](https://github.com/VirtueMe/forestboys/commit/ed690acacaa067d441256db30e6df9155d9b5461))
* **slugs:** redirect the old address of a renamed page to the page ([f9b626c](https://github.com/VirtueMe/forestboys/commit/f9b626c25c3e3c3464f164d3277afda99b912a68))
* **slugs:** rename through the helper, and let creates and deletes respect aliases ([8407573](https://github.com/VirtueMe/forestboys/commit/8407573391b29a47364364ba2ccf81da39408d04))


### Bug fixes

* **design:** use muted for separator text, not the rule colour ([499ca6f](https://github.com/VirtueMe/forestboys/commit/499ca6ffb837d9a2656abeb49438b8f28052a4f5))
* **events:** an answer for the old slug no longer marks the renamed event as missing ([5802f77](https://github.com/VirtueMe/forestboys/commit/5802f7732db3076814669a8ea7720fa2a213d5a4))
* **proposals:** delete an entity's own text, names and notes with it ([e22e8a3](https://github.com/VirtueMe/forestboys/commit/e22e8a3e706562b27bc27a0a71573d5d84f2b30b))
* **proposals:** stop the bundle stream from holding the Durable Object awake ([fa11696](https://github.com/VirtueMe/forestboys/commit/fa11696090dd55a622cf72418eb9d3420a7fb0d7))


### Documentation

* **events:** the slug preview in the editor ([a52d621](https://github.com/VirtueMe/forestboys/commit/a52d621f70c0be4d79df1d7d54dc4cae718183d7)), closes [#96](https://github.com/VirtueMe/forestboys/issues/96)
* **routing:** old addresses are a 302, in the server and in the app ([d866dd9](https://github.com/VirtueMe/forestboys/commit/d866dd94b81fa862c58a5c20de2f701b22d240ed)), closes [#96](https://github.com/VirtueMe/forestboys/issues/96)
* **schema:** a Description never outlives its entity ([b95bf06](https://github.com/VirtueMe/forestboys/commit/b95bf06aa2c6d9b398083d3a30ffdad8b051a6fc))
* **schema:** define the CourseOverview node ([be4e841](https://github.com/VirtueMe/forestboys/commit/be4e8417149aec984ce02b8f789828f27a4c60af))
* **schema:** document the ATTENDED and HAS_ATTENDANCE_NOTE edges ([48e9add](https://github.com/VirtueMe/forestboys/commit/48e9adde652518c0bebbc66a469fe608c15d70cb))
* **schema:** SlugAlias node and a uniqueness constraint for it ([5183faf](https://github.com/VirtueMe/forestboys/commit/5183faf50957a0e49e9b181cc9656292c823849f))
* **slugs:** who writes aliases, and the sync exception ([72579fb](https://github.com/VirtueMe/forestboys/commit/72579fb7aca580bb35563b27f30d96962b690f4d)), closes [#96](https://github.com/VirtueMe/forestboys/issues/96)

## [0.10.1](https://github.com/VirtueMe/forestboys/compare/v0.10.0...v0.10.1) (2026-10-10)


### Bug fixes

* **pwa:** let sitemap.txt, robots.txt and manifest.json reach the network ([26477f0](https://github.com/VirtueMe/forestboys/commit/26477f0212d28266bee9a2e6c918da0b5de1c37b))

## [0.10.0](https://github.com/VirtueMe/forestboys/compare/v0.9.2...v0.10.0) (2026-10-10)


### Features

* **middleware:** answer 404 for unknown entity pages ([b0cf2c5](https://github.com/VirtueMe/forestboys/commit/b0cf2c5708d2aa079fb0a64cc071fe51f0a85cd4)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)
* **routing:** drop the 404.html redirect ([efd1355](https://github.com/VirtueMe/forestboys/commit/efd13551406d5c44c75cee9520769249fcf52a20)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)
* **sitemap:** keep the list of existing pages in KV ([143a739](https://github.com/VirtueMe/forestboys/commit/143a7396e57c0e1f77bda2f972afd0869e4f780d)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)
* **sitemap:** let the daily sync ask for a rebuild ([68903b2](https://github.com/VirtueMe/forestboys/commit/68903b255fcd9957ffb669d0b0ac525528ffdfff)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)
* **sitemap:** rebuild the list when a page is created, renamed or deleted ([5cb4d1c](https://github.com/VirtueMe/forestboys/commit/5cb4d1caa4e8da8262b7d85278f75d22fb9fc357)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)
* **sitemap:** serve sitemap.txt and robots.txt ([3c9a1d0](https://github.com/VirtueMe/forestboys/commit/3c9a1d0a01571b1e4c25706613ef6ac8cc992280)), closes [#220](https://github.com/VirtueMe/forestboys/issues/220)

## [0.9.2](https://github.com/VirtueMe/forestboys/compare/v0.9.1...v0.9.2) (2026-10-09)


### Bug fixes

* **editor:** keep the expanded editor 960px wide on large screens ([c637402](https://github.com/VirtueMe/forestboys/commit/c6374025eb98b7cae9b0b157d3c4f2f18c32746f)), closes [#214](https://github.com/VirtueMe/forestboys/issues/214)
* **editor:** keep two-digit list numbers on one line ([24a6eab](https://github.com/VirtueMe/forestboys/commit/24a6eab3a8934cdb7574fc907958f6e1633faf67)), closes [#213](https://github.com/VirtueMe/forestboys/issues/213)

## [0.9.1](https://github.com/VirtueMe/forestboys/compare/v0.9.0...v0.9.1) (2026-10-09)


### Bug fixes

* **descriptions:** nest lists correctly and style them in one place ([f554bba](https://github.com/VirtueMe/forestboys/commit/f554bba988e5aa3f08c6bcc923380e2744c908af))

## [0.9.0](https://github.com/VirtueMe/forestboys/compare/v0.8.0...v0.9.0) (2026-10-09)


### Features

* **pwa:** link the web app manifest, served from the site name ([30d0af4](https://github.com/VirtueMe/forestboys/commit/30d0af4b783d81c58d5c74f2c042a3f2ea55321b)), closes [#204](https://github.com/VirtueMe/forestboys/issues/204)

## [0.8.0](https://github.com/VirtueMe/forestboys/compare/v0.7.0...v0.8.0) (2026-10-09)


### Features

* **admin:** the site's name is a setting an admin can change ([f7f19ad](https://github.com/VirtueMe/forestboys/commit/f7f19ad47c521f46aaa07ea80b77f1eff3c34a07))
* **design:** use the flag favicon, PWA icons and a 404 page ([16f8084](https://github.com/VirtueMe/forestboys/commit/16f80840b46fb4c32eb3338d394bb9d8efb0c6e2)), closes [#105](https://github.com/VirtueMe/forestboys/issues/105)


### Bug fixes

* **design:** centre the 404 art and give the button room ([5e17bf2](https://github.com/VirtueMe/forestboys/commit/5e17bf24bc47bc417f82f83fff1ebb2b1676a6e1)), closes [#105](https://github.com/VirtueMe/forestboys/issues/105)

## [0.7.0](https://github.com/VirtueMe/forestboys/compare/v0.6.0...v0.7.0) (2026-10-09)


### Features

* **admin:** «Slett» archives a bundle, which can be read and restored ([f27e955](https://github.com/VirtueMe/forestboys/commit/f27e95546b9a51bd820f4b540f05ee65844af347))
* **admin:** a bundle can be annotated, as a whole and per entity ([bf7fe38](https://github.com/VirtueMe/forestboys/commit/bf7fe382793faffdc4079ced0ef9e0fe686670db))
* **admin:** a bundle records its events, with who did what and when ([c893bf7](https://github.com/VirtueMe/forestboys/commit/c893bf7664868884200331d6f473cad18a5cb3fd))
* **admin:** filter and page the proposals list from an index ([c78b85f](https://github.com/VirtueMe/forestboys/commit/c78b85ff67a3547ffa17bb7189fba0f6040213d9))
* **bundles:** nodes and edges an accepted bundle creates say where they came from ([7ff8b38](https://github.com/VirtueMe/forestboys/commit/7ff8b3869f50de55d7ad2c1aaedcc1ae61431f8e)), closes [#157](https://github.com/VirtueMe/forestboys/issues/157)
* **bundles:** packages of entity snapshots, and the comparison that turns them into ops ([3db576c](https://github.com/VirtueMe/forestboys/commit/3db576c4e22c43485bd5a8bfd84385ceb58939c8)), closes [#159](https://github.com/VirtueMe/forestboys/issues/159)
* **bundles:** refuse to create an entity that already exists ([580a98b](https://github.com/VirtueMe/forestboys/commit/580a98bb7355e069d2ecb4e1662b70b8ef2a0365))
* **bundles:** scripts that write a package for a list of entities and turn a package into a bundle ([5f97e90](https://github.com/VirtueMe/forestboys/commit/5f97e90d234fe34cf062b56592a7c9ba02cd2ed5)), closes [#159](https://github.com/VirtueMe/forestboys/issues/159)
* **bundles:** send bundle files to a site's ingest ([c0f21fd](https://github.com/VirtueMe/forestboys/commit/c0f21fd3c1424d8b5fe50791f5c6b9d8fcb55ce9))
* **bundles:** set-description, three more kinds and a package origin in ingest and apply ([a5007b9](https://github.com/VirtueMe/forestboys/commit/a5007b90f9c1d4cd5c83355b17d679e4b693fbed)), closes [#161](https://github.com/VirtueMe/forestboys/issues/161)
* **outlines:** convert the nodes made from outlines into bundles for Jan to accept ([787ca70](https://github.com/VirtueMe/forestboys/commit/787ca70d17e55c04d39a6c5ed33e25cc7788d110)), closes [#158](https://github.com/VirtueMe/forestboys/issues/158)
* **outlines:** the version of an outline is a hash of its text, and the accept records what was absorbed ([bcbaa22](https://github.com/VirtueMe/forestboys/commit/bcbaa224be214b85651f5212df0e04a0bcae2cf1)), closes [#157](https://github.com/VirtueMe/forestboys/issues/157)
* **preview:** review preview for Article ([56998e1](https://github.com/VirtueMe/forestboys/commit/56998e124976b02b5bb740e45271294f88fed1fe))
* **preview:** review preview for EquipmentType ([1d1d9b0](https://github.com/VirtueMe/forestboys/commit/1d1d9b0cd462eadd17a742109bd9a065338f5ca5))
* **preview:** review preview for Source ([7d1c02d](https://github.com/VirtueMe/forestboys/commit/7d1c02de96590f57bbbb474507b70c083bdd2cf4))


### Bug fixes

* **a11y:** edit mode meets the design checks: placeholder, editor name, target size ([98274b5](https://github.com/VirtueMe/forestboys/commit/98274b587ab4639f36e637a9b11abbbfd4348aa8)), closes [#146](https://github.com/VirtueMe/forestboys/issues/146)
* **a11y:** events have an h1 and h2 sections ([a8bb601](https://github.com/VirtueMe/forestboys/commit/a8bb6010fb526319da7ebb1b63519f14651b6b1e)), closes [#132](https://github.com/VirtueMe/forestboys/issues/132)
* **a11y:** section headings on the entity pages are h2 ([fccaf17](https://github.com/VirtueMe/forestboys/commit/fccaf1718ceabe97ca70d561ccd0cac8083cf4f4)), closes [#132](https://github.com/VirtueMe/forestboys/issues/132)
* **a11y:** the edit panes' section headings are h2 ([e70cba9](https://github.com/VirtueMe/forestboys/commit/e70cba92b0df41cbc9620317590daebfb580f484)), closes [#132](https://github.com/VirtueMe/forestboys/issues/132)
* **a11y:** the external-link arrow is hidden from screen readers ([94fa1d4](https://github.com/VirtueMe/forestboys/commit/94fa1d454f850e949d5bc710390e4ddd91168ce4)), closes [#139](https://github.com/VirtueMe/forestboys/issues/139)
* **a11y:** the organisation filter has a name ([0c29eb9](https://github.com/VirtueMe/forestboys/commit/0c29eb92ef39cf236fb34b96d0f4fb94a3099855)), closes [#139](https://github.com/VirtueMe/forestboys/issues/139)
* **a11y:** the person page's section headings are h2 ([7e011f2](https://github.com/VirtueMe/forestboys/commit/7e011f2766d7ccab244a9080b9421fd883114304)), closes [#132](https://github.com/VirtueMe/forestboys/issues/132)
* **admin:** derive a bundle's status and set aside what accept refuses ([ed6ee9f](https://github.com/VirtueMe/forestboys/commit/ed6ee9fe2df3636ec7c6c3b86e62c78f78ebd080))
* **admin:** leave a deleted bundle for the list and say so ([f1b9c21](https://github.com/VirtueMe/forestboys/commit/f1b9c210ffc9e942f72ba0eb87f4eba97342c383))
* **api:** ingest asks the graph through the Query API, and a failed lookup is a failure ([efcd1e1](https://github.com/VirtueMe/forestboys/commit/efcd1e14adc211dec6c140246d251d4f98263d74)), closes [#176](https://github.com/VirtueMe/forestboys/issues/176)
* **design:** muted and faded-red meet AA, and nothing is tolerated ([87e7d47](https://github.com/VirtueMe/forestboys/commit/87e7d470816373ffc27aec29d4a76b969548ab23)), closes [#134](https://github.com/VirtueMe/forestboys/issues/134)
* **editor:** Lagre saves what is on the screen, not the last reported draft ([dcc96a8](https://github.com/VirtueMe/forestboys/commit/dcc96a823aee2d90e64623ba23d33c9aeb751d0a)), closes [#145](https://github.com/VirtueMe/forestboys/issues/145)
* **editor:** no heading on a list item: the toolbar refuses it, the check ignores it ([e4ce3a2](https://github.com/VirtueMe/forestboys/commit/e4ce3a25bc3d85617245cbb02cd22ec94d352a1b)), closes [#144](https://github.com/VirtueMe/forestboys/issues/144)
* **preview:** the preview window gets the entity's slug from the panel, not the URL ([b957580](https://github.com/VirtueMe/forestboys/commit/b95758098bb4e9460b501d0bc94591a586af1ac4)), closes [#178](https://github.com/VirtueMe/forestboys/issues/178)
* **tools:** stop dev:worker cleanly on Ctrl-C ([1275114](https://github.com/VirtueMe/forestboys/commit/12751148aec7ee788356f28cd77be50c4d295b02)), closes [#201](https://github.com/VirtueMe/forestboys/issues/201)


### Documentation

* **agents:** describe the Neo4j app, not the Sanity-backed one ([304685b](https://github.com/VirtueMe/forestboys/commit/304685b926c895dcac0aee423f5f04eb0ed1fc8e)), closes [#37](https://github.com/VirtueMe/forestboys/issues/37)
* **bundles:** origin stamps, the version of an outline and its state ([dde25eb](https://github.com/VirtueMe/forestboys/commit/dde25eb85d048d591293de32264e9c2710fbd222)), closes [#157](https://github.com/VirtueMe/forestboys/issues/157)
* **design:** follow the DESIGN.md spec, and declare the colour pairs ([9f37f19](https://github.com/VirtueMe/forestboys/commit/9f37f19d05f5d15dc7d922edab774fb61e002a39)), closes [#134](https://github.com/VirtueMe/forestboys/issues/134)
* **proposals:** write down the shared decision for the per-bundle records ([ca5579b](https://github.com/VirtueMe/forestboys/commit/ca5579b276b85af629e154f820013687fccb7ac2))

## [0.6.0](https://github.com/VirtueMe/forestboys/compare/v0.5.0...v0.6.0) (2026-10-06)


### Features

* **editor:** bound the text area so the toolbar stays in view ([248a4b1](https://github.com/VirtueMe/forestboys/commit/248a4b14f9591f08a8c29baa935e3caee83d146f)), closes [#123](https://github.com/VirtueMe/forestboys/issues/123)
* **editor:** check the heading outline of a description ([ca8087c](https://github.com/VirtueMe/forestboys/commit/ca8087c3e43cd8f337dd6a2065c2c322edca9be9)), closes [#127](https://github.com/VirtueMe/forestboys/issues/127)
* **editor:** edit the link text in the link popup ([9ac9083](https://github.com/VirtueMe/forestboys/commit/9ac9083cc226ee3d242f0784dfb244b0f4f64102)), closes [#126](https://github.com/VirtueMe/forestboys/issues/126)
* **editor:** expand the editor to the full window and show the link as an icon ([70f8261](https://github.com/VirtueMe/forestboys/commit/70f8261d049a9a7132a4c86f22413fcb5dc0e84b)), closes [#123](https://github.com/VirtueMe/forestboys/issues/123)
* **editor:** group H3 with its menu, and let outside changes reach the editor ([f55b376](https://github.com/VirtueMe/forestboys/commit/f55b37636e3c926b0e66f0d62da9ab15f26a5ff5)), closes [#127](https://github.com/VirtueMe/forestboys/issues/127)
* **editor:** H4 to H6 in the description editor ([247eaa1](https://github.com/VirtueMe/forestboys/commit/247eaa12705d73868550a720a8e8866986d58f7e)), closes [#127](https://github.com/VirtueMe/forestboys/issues/127)
* **editor:** refuse to save headings that break the outline ([1ad80aa](https://github.com/VirtueMe/forestboys/commit/1ad80aa0b7821339d7ba0ee2c78dd84904788a04)), closes [#127](https://github.com/VirtueMe/forestboys/issues/127)
* **editor:** show, add, change and remove links in the description editor ([c0c89db](https://github.com/VirtueMe/forestboys/commit/c0c89dbbabe24b227c14f66ede4b8ad978f35096)), closes [#110](https://github.com/VirtueMe/forestboys/issues/110)
* **editor:** support bullet and numbered lists ([6981a6a](https://github.com/VirtueMe/forestboys/commit/6981a6a4bc077ff2f91c6595154becf204841715)), closes [#124](https://github.com/VirtueMe/forestboys/issues/124)
* **sync:** store TNA links for AIR 27 references in event descriptions ([38266d1](https://github.com/VirtueMe/forestboys/commit/38266d1593d9bd4716fdeb2e8bd0c847bd7b7ebf)), closes [#106](https://github.com/VirtueMe/forestboys/issues/106)
* **sync:** sync transport name, type, unit and regser from Sanity ([8652ccd](https://github.com/VirtueMe/forestboys/commit/8652ccdd15dbd55177cbad05ffc3f64496ed3934)), closes [#112](https://github.com/VirtueMe/forestboys/issues/112)


### Bug fixes

* **editor:** hang the link and person popups from the toolbar ([c3b8464](https://github.com/VirtueMe/forestboys/commit/c3b8464e9a2913d209f81dc82f39236abff517ff)), closes [#123](https://github.com/VirtueMe/forestboys/issues/123)
* **sync:** import links written with a leading or trailing space ([c1f246f](https://github.com/VirtueMe/forestboys/commit/c1f246f5663b94e519b977febc842094f6d94e83)), closes [#113](https://github.com/VirtueMe/forestboys/issues/113)
* **sync:** import location descriptions from Sanity and keep them in step ([03e5be6](https://github.com/VirtueMe/forestboys/commit/03e5be668433663980b9f68c1015334980dc0ccd)), closes [#99](https://github.com/VirtueMe/forestboys/issues/99)
* **sync:** import station descriptions from Sanity and keep them in step ([f0e46c2](https://github.com/VirtueMe/forestboys/commit/f0e46c22b6af3c1e4100e0ff78ddffb79fb75add)), closes [#99](https://github.com/VirtueMe/forestboys/issues/99)
* **sync:** import transport descriptions from Sanity and keep them in step ([c2324a5](https://github.com/VirtueMe/forestboys/commit/c2324a58afd5e24227443a9ae11918600ee035a7)), closes [#99](https://github.com/VirtueMe/forestboys/issues/99)
* **sync:** rewrite an event description edited in the graph from Sanity ([fd82cc2](https://github.com/VirtueMe/forestboys/commit/fd82cc235c6fdb16645a96f8cc6a88a4f82062c5)), closes [#119](https://github.com/VirtueMe/forestboys/issues/119)
* **transport:** let the editor's unit win over the imported rawUnit ([0d09fbf](https://github.com/VirtueMe/forestboys/commit/0d09fbfe146fd9526cd4b06aef2616c43969097f)), closes [#112](https://github.com/VirtueMe/forestboys/issues/112)
* **transport:** show the unit line and tidy whitespace in transport fields ([951feda](https://github.com/VirtueMe/forestboys/commit/951feda2922d61f8f3ba48f2f26b609e422485f0)), closes [#112](https://github.com/VirtueMe/forestboys/issues/112)

## [0.5.0](https://github.com/VirtueMe/forestboys/compare/v0.4.0...v0.5.0) (2026-10-05)


### Features

* **events:** replace TimelineJS with a timeline that only draws what is in view ([d27847d](https://github.com/VirtueMe/forestboys/commit/d27847dafa4b0134589ee0232ce0855c14af7baa)), closes [#88](https://github.com/VirtueMe/forestboys/issues/88)

## [0.4.0](https://github.com/VirtueMe/forestboys/compare/v0.3.0...v0.4.0) (2026-10-05)


### Features

* **admin:** list of description links that lead nowhere ([db482b6](https://github.com/VirtueMe/forestboys/commit/db482b639ec9c044f0e7b75e4f40aabb1ca0408c)), closes [#95](https://github.com/VirtueMe/forestboys/issues/95)
* **admin:** open a home-page card from the dead-link list ([7e15379](https://github.com/VirtueMe/forestboys/commit/7e153796ba35df9f5c03e618d7ca09a4e1d99c3a)), closes [#95](https://github.com/VirtueMe/forestboys/issues/95)
* **admin:** refuse new description links that lead nowhere ([4697bed](https://github.com/VirtueMe/forestboys/commit/4697bedd38089479ff51a54f55f6ed86c2cc9fa7)), closes [#95](https://github.com/VirtueMe/forestboys/issues/95)
* **admin:** show link problems in the description editor ([ec48b81](https://github.com/VirtueMe/forestboys/commit/ec48b81d35a6fc041c47a86664a24080e2705603)), closes [#95](https://github.com/VirtueMe/forestboys/issues/95)
* **links:** check description links against the pages that exist ([4cbd715](https://github.com/VirtueMe/forestboys/commit/4cbd7155a26e4999e5f5d0761ed89dbe8f59de3b)), closes [#95](https://github.com/VirtueMe/forestboys/issues/95)


### Bug fixes

* **events:** links in descriptions lead somewhere, or say they don't ([f454082](https://github.com/VirtueMe/forestboys/commit/f4540823c087eb14a49042e225410fda8085a222)), closes [#90](https://github.com/VirtueMe/forestboys/issues/90)
* **events:** show the event's «Nyttige lenker» section ([05a8791](https://github.com/VirtueMe/forestboys/commit/05a87916e4748c58be69d18bb0f0babf6bd218db)), closes [#93](https://github.com/VirtueMe/forestboys/issues/93)
* **events:** transport and station pages list their operations ([ac7713e](https://github.com/VirtueMe/forestboys/commit/ac7713e51b413b3c347b93a803eda840a1b3f749)), closes [#97](https://github.com/VirtueMe/forestboys/issues/97)

## [0.3.0](https://github.com/VirtueMe/forestboys/compare/v0.2.0...v0.3.0) (2026-10-05)


### Features

* **changelog:** let an admin set how many releases the page shows ([7508333](https://github.com/VirtueMe/forestboys/commit/7508333d775d8c6aadace71e69b1308b5b3bd96b))
* **changelog:** show the changelog on its own page ([d8528e3](https://github.com/VirtueMe/forestboys/commit/d8528e33f565470c8485c79747338f2ede3f052f))
* **footer:** show how many commits the build is past the latest release ([9b7348c](https://github.com/VirtueMe/forestboys/commit/9b7348c30849635b6272629d073a051d0e3ff149))
* **person:** merge courses and training into «Har deltatt på» ([51e8016](https://github.com/VirtueMe/forestboys/commit/51e80161eb6aa15490db2dffdc875b7a1c168656)), closes [#70](https://github.com/VirtueMe/forestboys/issues/70)
* **roles:** flag a role as «Har deltatt på» ([ed1d077](https://github.com/VirtueMe/forestboys/commit/ed1d077716b5702c0f168e61f0aba3511dc47c79)), closes [#70](https://github.com/VirtueMe/forestboys/issues/70)
* **station:** edit a station's other names ([718745b](https://github.com/VirtueMe/forestboys/commit/718745b58941e28becbb488f27028296fd948563)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** give a station a category and call the type its function ([a41ae74](https://github.com/VirtueMe/forestboys/commit/a41ae743871c3662ec213edb33cd0285a7e34317)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** group a station's participants by role ([2cc50d1](https://github.com/VirtueMe/forestboys/commit/2cc50d120e3ee98c007c88eef4277a300b049b24)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** import a station's people links with a default role ([432e7e4](https://github.com/VirtueMe/forestboys/commit/432e7e45b5b86c758bb00fa92b9c56154ab9e5dd)), closes [#70](https://github.com/VirtueMe/forestboys/issues/70)
* **station:** one list of sources per station ([d9b3a3d](https://github.com/VirtueMe/forestboys/commit/d9b3a3d2f4fb80264a52d790450a54fa75f67662)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** show a station's other names and search on them ([7542b74](https://github.com/VirtueMe/forestboys/commit/7542b747e6344111930b2d9bab6ffc33d83ef11e)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** show the station on a map and pick its coordinates there ([9c70291](https://github.com/VirtueMe/forestboys/commit/9c70291979279cd86005fc11260a764f3ce92e52)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **station:** store a station's other names as Name nodes ([90f0a61](https://github.com/VirtueMe/forestboys/commit/90f0a61d695bfacab555685b0c8dcfa6f694dc52)), closes [#72](https://github.com/VirtueMe/forestboys/issues/72)
* **sync:** save an undo file before --stamp --write adds stamps ([bd226c5](https://github.com/VirtueMe/forestboys/commit/bd226c5dd4167a60ca04f8cf3d645f04da7ebe83)), closes [#80](https://github.com/VirtueMe/forestboys/issues/80)
* **sync:** stamp the baseline into the graph with --stamp ([39c20c4](https://github.com/VirtueMe/forestboys/commit/39c20c4967adb66733d3c6cbd6ea2b46e0793280)), closes [#80](https://github.com/VirtueMe/forestboys/issues/80)


### Bug fixes

* **footer:** fetch the tags in Cloudflare and CI builds ([cfd9a56](https://github.com/VirtueMe/forestboys/commit/cfd9a56df353a6ebe3c9016fb89a2be92cbe360a))
* **sync:** let the syncs run without the baseline files ([dc818aa](https://github.com/VirtueMe/forestboys/commit/dc818aa934eb03813342ce84352be09308b7579f)), closes [#80](https://github.com/VirtueMe/forestboys/issues/80)


### Refactoring

* **scripts:** group the scripts by purpose ([1bc0a65](https://github.com/VirtueMe/forestboys/commit/1bc0a65325b83c321c96ea93b0543d425b18ad68)), closes [#79](https://github.com/VirtueMe/forestboys/issues/79)


### Documentation

* **migration:** say what the Clojure project is and which rounds it has ([381d122](https://github.com/VirtueMe/forestboys/commit/381d1221589e72cbcc2561e0a260659a976e6a2c)), closes [#79](https://github.com/VirtueMe/forestboys/issues/79)
* **scripts:** point every path at the new folders and say what each is ([9e1994c](https://github.com/VirtueMe/forestboys/commit/9e1994c3fd8add30a0d92169eaf0843b5621df77)), closes [#79](https://github.com/VirtueMe/forestboys/issues/79)

## [0.2.0](https://github.com/VirtueMe/forestboys/compare/v0.1.0...v0.2.0) (2026-10-04)


### Features

* **admin:** Brukere page, menu badge and "Sjekk på nytt" ([3e6fc85](https://github.com/VirtueMe/forestboys/commit/3e6fc85e783f485af9a0105584c6edcecf4c89bb)), closes [#58](https://github.com/VirtueMe/forestboys/issues/58)
* **admin:** editors see their saves at once ([c0159c5](https://github.com/VirtueMe/forestboys/commit/c0159c51baf41b308c37507fde8d9511f60fe471)), closes [#55](https://github.com/VirtueMe/forestboys/issues/55)
* **admin:** endpoints and rules for reviewing access requests ([514f633](https://github.com/VirtueMe/forestboys/commit/514f633c33c61fb716c6239f600e1ac047497776)), closes [#58](https://github.com/VirtueMe/forestboys/issues/58)
* **person:** keep the heading to the name, show dekknavn on its own line ([53e8efb](https://github.com/VirtueMe/forestboys/commit/53e8efb41fb03da8e4da31cbeda16f675424a592)), closes [#69](https://github.com/VirtueMe/forestboys/issues/69)
* show the app version and changelog in the footer ([abdb9f9](https://github.com/VirtueMe/forestboys/commit/abdb9f9c9d75d0e9a2704fa89784df33b8fb1eac)), closes [#30](https://github.com/VirtueMe/forestboys/issues/30)


### Bug fixes

* **auth:** read the role from D1 instead of trusting the cookie ([a6618b0](https://github.com/VirtueMe/forestboys/commit/a6618b0e79df7d62ab60713f80c2d868ba7b6706)), closes [#58](https://github.com/VirtueMe/forestboys/issues/58)
* **auth:** show the failure code when it has capital letters ([5eda27b](https://github.com/VirtueMe/forestboys/commit/5eda27bd67607896c2d531612d1c7c6303ffa260)), closes [#14](https://github.com/VirtueMe/forestboys/issues/14)
* **auth:** show why a GitHub sign-in failed ([226b216](https://github.com/VirtueMe/forestboys/commit/226b216648b59843c41e646f2b0eb97fae8ad968)), closes [#14](https://github.com/VirtueMe/forestboys/issues/14)
* **events:** add the missing route for saving event descriptions ([04b5190](https://github.com/VirtueMe/forestboys/commit/04b519061bddcc78c5e9967eb3bb63d3daf49f14)), closes [#65](https://github.com/VirtueMe/forestboys/issues/65)
* **events:** import event text as HAS_CONTENT and move the existing one ([f331309](https://github.com/VirtueMe/forestboys/commit/f3313093045e6246b2dcacee35a007bd08c687ae)), closes [#63](https://github.com/VirtueMe/forestboys/issues/63)
* **pwa:** let /auth, /api and /images bypass the service worker ([2e86075](https://github.com/VirtueMe/forestboys/commit/2e86075239748810840893021bc4c9cce902fd95)), closes [#14](https://github.com/VirtueMe/forestboys/issues/14)

## 0.1.0 (2026-10-03)


### Features

* **auth:** sign in with GitHub ([5d3f271](https://github.com/VirtueMe/forestboys/commit/5d3f2719e8246162d2235cf90f7132de6cdbed54)), closes [#14](https://github.com/VirtueMe/forestboys/issues/14)


### Bug fixes

* **auth:** TextDecoder options for the build's type check ([d2257ae](https://github.com/VirtueMe/forestboys/commit/d2257aeedf788a8f2d75b511463fa18256619c4d))


### Documentation

* add contributing guide, code of conduct, security policy and codeowners ([b5ab89e](https://github.com/VirtueMe/forestboys/commit/b5ab89e17b010beb610134da55737477350919b5)), closes [#19](https://github.com/VirtueMe/forestboys/issues/19)
* rewrite README for the Neo4j-based main ([53c6d0f](https://github.com/VirtueMe/forestboys/commit/53c6d0f11780407a446269c4ebf8659890587603)), closes [#21](https://github.com/VirtueMe/forestboys/issues/21)
