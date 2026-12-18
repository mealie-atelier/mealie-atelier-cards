import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const code = readFileSync(new URL("../src/studio-core.js", import.meta.url), "utf8");
const Studio = runInNewContext(code + "\nAtelierStudio", {
  Date,
  Intl,
  Number,
  Math,
  String,
  Set,
  Map,
});
const recipe = (id, ingredients, time = 25, servings = 2) => ({
  id,
  slug: id,
  name: id,
  totalTime: time,
  recipeServings: servings,
  recipeIngredient: ingredients.map((display) => ({ display })),
  recipeInstructions: [{ text: "Wasche die Tomaten." }],
});
test("ingredient normalization and unit conversions", () => {
  assert.equal(Studio.parseIngredient("1,5 kg Kartoffeln").quantity, 1500);
  assert.equal(Studio.parseIngredient("2 EL Öl").estimated, true);
  assert.equal(Studio.parseIngredient("250 ml Milch").unit, "ml");
  assert.equal(Studio.scaleIngredient("200 g Mehl", 3, 2), "300 g Mehl");
  assert.equal(Studio.scaleIngredient("1,5 EL Öl", 4, 2), "3 EL Öl");
  assert.equal(Studio.scaleIngredient("½ Zitrone", 4, 2), "1 Zitrone");
  assert.equal(Studio.scaleIngredient("Salz nach Geschmack", 4, 2), "Salz nach Geschmack");
});
test("recommendations prefer recipes using pantry / respecting time / ratings", () => {
  const items = [
    recipe("A", ["500 g Tomaten", "100 g Nudeln"], 20),
    recipe("B", ["2 kg Pilze"], 60),
  ];
  const scores = Studio.suggest(
    items,
    { maxMinutes: 25 },
    [{ name: "Tomaten", amount: 500, unit: "g" }],
    { A: { rating: 5 } },
  );
  assert.equal(scores[0].slug, "A");
  assert.equal(scores[0].available, 1);
});
test("week plans avoid occupied dinner, use overlap and leftovers without overwriting", () => {
  const items = [
    recipe("A", ["500 g Tomaten", "100 g Nudeln"], 20, 4),
    recipe("B", ["300 g Tomaten", "80 g Reis"], 20, 2),
  ];
  const plan = Studio.planWeek(
    items,
    { people: 2, maxMinutes: 40 },
    [],
    {},
    [{ date: "2026-10-28", entryType: "dinner" }],
    new Date("2026-10-28T12:00:00Z"),
  );
  assert.ok(plan.every((x) => !(x.date === "2026-10-28" && x.meal_type === "dinner")));
  assert.ok(plan.some((x) => x.meal_type === "lunch"));
});
test("shopping groups quantities and removes known stock, warns on unknown measures", () => {
  const a = recipe("A", ["500 g Tomaten", "2 EL Öl"]),
    b = recipe("B", ["300 g Tomaten"]);
  const list = Studio.shoppingNeeds([a, b], [{ name: "Tomaten", amount: 500, unit: "g" }]);
  assert.equal(list.find((x) => x.name === "Tomaten").needed, 300);
  assert.ok(list.find((x) => x.name === "Öl").uncertain);
});
test("audit flags missing measures and duplicate rows, child tasks forbid dangerous steps", () => {
  const r = recipe("X", ["Tomaten", "Tomaten"]);
  r.recipeInstructions.push({ text: "Das Messer zum Schneiden nutzen." });
  assert.ok(Studio.audit(r).problems.length >= 2);
  assert.equal(Studio.safeHelperTasks(r).length, 1);
  assert.ok(Studio.substitutions("Sahne").length > 0);
});
test("expired and empty pantry stock must not be advertised as available", () => {
  const ingredients = recipe("A", ["400 g Kartoffeln"]);
  const expired = [{ name: "Kartoffeln", amount: 900, unit: "g", expires: "2020-01-01" }];
  assert.equal(Studio.recommendation(ingredients, { maxMinutes: 40 }, expired, {}).available, 0);
  const empty = [{ name: "Kartoffeln", amount: 0, unit: "g" }];
  assert.equal(Studio.shoppingNeeds([ingredients], empty, { people: 2 })[0].needed, 400);
});
test("household scale, favorite ratings and explicitly marked staple stock", () => {
  const items = [recipe("A", ["100 g Reis"], 25, 2), recipe("B", ["200 g Brot"], 25, 2)];
  const needs = Studio.shoppingNeeds(
    [items[0]],
    [{ name: "Reis", amount: 0, unit: "g", staple: true }],
    { people: 4 },
  );
  assert.equal(needs.length, 0, "Staples manually confirmed as always available");
  assert.equal(Studio.shoppingNeeds([items[0]], [], { people: 4 })[0].needed, 200);
  const sorted = Studio.suggest(items, { maxMinutes: 40 }, [], {
    A: { favorite: true, rating: 5 },
  });
  assert.equal(sorted[0].slug, "A");
});

test("two ingredients cannot consume the same stock twice", () => {
  const dish = recipe("double", ["500 g Tomaten", "500 g Tomaten"]);
  const result = Studio.recommendation(dish, {}, [{ name: "Tomaten", amount: 700, unit: "g" }], {});
  assert.equal(result.available, 1);
  assert.equal(result.missing, 1);
  assert.equal(result.unknown, 0);
});
test("Kochinspo filters by meal style, child-friendly heat, and ranks portions/pantry choices", () => {
  const vegan = recipe("Linsen-Bowl", ["200 g Linsen", "1 Stück Karotte"], 20, 4);
  vegan.tags = [{ name: "Vegan" }, { name: "Familie" }];
  const meat = recipe("Bacon-Pasta", ["100 g Speck", "100 g Nudeln"], 30, 2);
  const fish = recipe("Lachs", ["200 g Lachs", "200 g Kartoffeln"], 35, 2);
  const spicy = recipe("Chili-Pasta", ["100 g Nudeln", "1 EL Chili"], 20, 2);
  spicy.tags = [{ name: "Vegan" }];
  const items = [vegan, meat, fish, spicy];
  assert.deepEqual(
    Studio.suggest(items, { mealStyle: "vegan" })
      .map((x) => x.slug)
      .sort(),
    ["Chili-Pasta", "Linsen-Bowl"],
  );
  assert.deepEqual(
    Studio.suggest(items, { mealStyle: "vegetarian" })
      .map((x) => x.slug)
      .sort(),
    ["Chili-Pasta", "Linsen-Bowl"],
  );
  assert.deepEqual(
    Studio.suggest(items, { mealStyle: "meat" }).map((x) => x.slug),
    ["Bacon-Pasta"],
  );
  assert.deepEqual(
    Studio.suggest(items, { mealStyle: "fish" }).map((x) => x.slug),
    ["Lachs"],
  );
  assert.deepEqual(
    Studio.suggest([vegan, spicy], { mealStyle: "vegan", kidFriendly: true }).map((x) => x.slug),
    ["Linsen-Bowl"],
  );
  const pantryRanked = Studio.suggest([vegan, meat], { people: 4, usePantry: false }, [], {});
  assert.equal(pantryRanked[0].servings, 4);
  assert.ok(
    pantryRanked.every(
      (x) => !x.reasons.some((reason) => reason.key === "studioReasonPantryUnchecked"),
    ),
  );
});
test("Kochinspo recognises meat and fish inside German compound words", () => {
  const soup = recipe(
    "Haehnchensuppe",
    ["450 g Hähnchenbrust", "1,2 l Hühnerbrühe", "2 Möhren"],
    50,
    4,
  );
  const ragu = recipe("Ragu", ["500 g Rinderhackfleisch", "1 Dose Tomaten"], 60, 4);
  const salmon = recipe("Lachsnudeln", ["200 g Lachsfilet", "250 g Nudeln"], 25, 2);
  const shrimp = recipe("Garnelenpfanne", ["300 g Garnelen", "1 Zucchini"], 20, 2);
  const veggie = recipe(
    "Pilzpfanne",
    ["300 g Austernpilze", "250 g Muschelnudeln", "1 Stück Parmesanrinde"],
    25,
    2,
  );
  const items = [soup, ragu, salmon, shrimp, veggie];
  const slugs = (profile) =>
    Studio.suggest(items, profile)
      .map((x) => x.slug)
      .sort();
  assert.deepEqual(slugs({ mealStyle: "meat" }), ["Haehnchensuppe", "Ragu"]);
  assert.deepEqual(slugs({ mealStyle: "fish" }), ["Garnelenpfanne", "Lachsnudeln"]);
  assert.deepEqual(slugs({ mealStyle: "vegetarian" }), ["Pilzpfanne"]);
});
test("Kochinspo finds the animal at the end of a compound and ignores look-alikes", () => {
  const dish = (slug, ...ingredients) => recipe(slug, ingredients, 30, 2);
  const items = [
    dish("Miesmuscheln", "1 kg Miesmuscheln", "200 ml Weißwein"),
    dish("Seelachs", "400 g Seelachsfilet"),
    dish("Lammschulter", "1,2 kg Lammschulter", "4 Knoblauchzehen"),
    dish("Hackbaellchen", "500 g Hackbällchen"),
    dish("Tomatensalat", "4 Fleischtomaten", "1 Zwiebel"),
    dish("Mangolassi", "Fruchtfleisch von 1 Mango", "300 g Joghurt"),
    dish("Ruehrei", "4 Hühnereier", "1 Entenei"),
    dish("Spiegelei", "1 Entenei", "1 Prise Salz"),
    dish("Veggiegrill", "4 vegane Bratwurst", "200 g Erbsenprotein Hack"),
    dish("Flammkuchen", "1 Flammkuchenteig", "2 EL Flachssamen", "1 Clementine"),
  ];
  const slugs = (profile) =>
    Studio.suggest(items, profile)
      .map((x) => x.slug)
      .sort();
  assert.deepEqual(slugs({ mealStyle: "meat" }), ["Hackbaellchen", "Lammschulter"]);
  assert.deepEqual(slugs({ mealStyle: "fish" }), ["Miesmuscheln", "Seelachs"]);
  assert.deepEqual(slugs({ mealStyle: "vegetarian" }), [
    "Flammkuchen",
    "Mangolassi",
    "Ruehrei",
    "Spiegelei",
    "Tomatensalat",
    "Veggiegrill",
  ]);
  assert.deepEqual(slugs({ mealStyle: "vegan" }), ["Flammkuchen", "Tomatensalat", "Veggiegrill"]);
});
test("Kochinspo filters against exact Mealie cookbook tag and category IDs", () => {
  const tagBook = {
    name: "Kindgerecht",
    slug: "kindgerecht",
    queryFilter: {
      parts: [{ attributeName: "tags.id", relationalOperator: "IN", value: ["tag-kids"] }],
    },
  };
  const categoryBook = {
    name: "Hauptgerichte",
    slug: "hauptgerichte",
    queryFilter: {
      parts: [
        { attributeName: "recipe_category.id", relationalOperator: "IN", value: ["category-main"] },
      ],
    },
  };
  const unsafeBook = {
    name: "Unsafe",
    slug: "unsafe",
    queryFilterString: 'tags.id IN ["tag-kids"]',
  };
  const kid = recipe("Kid", ["100 g Kartoffeln"]);
  kid.tags = [{ id: "tag-kids", name: "Kindgerecht" }];
  const main = recipe("Main", ["100 g Reis"]);
  main.recipeCategory = [{ id: "category-main", name: "Hauptgericht" }];
  const other = recipe("Other", ["100 g Bohnen"]);
  const books = [tagBook, categoryBook, unsafeBook];
  assert.deepEqual(
    Studio.supportedCookbooks(books)
      .map((x) => x.slug)
      .sort(),
    ["hauptgerichte", "kindgerecht"],
  );
  assert.deepEqual(
    Studio.suggest([kid, main, other], { cookbooks: ["kindgerecht"] }, [], {}, books).map(
      (x) => x.slug,
    ),
    ["Kid"],
  );
  assert.deepEqual(
    Studio.suggest(
      [kid, main, other],
      { cookbooks: ["kindgerecht", "hauptgerichte"] },
      [],
      {},
      books,
    )
      .map((x) => x.slug)
      .sort(),
    ["Kid", "Main"],
  );
  assert.deepEqual(
    Studio.suggest([kid, main, other], {}, [], {}, books)
      .map((x) => x.slug)
      .sort(),
    ["Kid", "Main", "Other"],
  );
  assert.deepEqual(
    Studio.suggest([kid, main, other], { cookbooks: ["unsafe"] }, [], {}, books),
    [],
  );
});
test("global search classifies recipe names, ingredients, combined matches, and broad backend matches", () => {
  const recipe = {
    name: "Frische Eierspätzle mit Bacon",
    description: "Cremige Soße",
    tags: [{ name: "Familie" }],
    recipeCategory: [{ name: "Hauptgericht" }],
    recipeIngredient: [{ display: "200 g Kirschtomaten" }, { food: { name: "Lauch" } }],
  };
  assert.equal(Studio.searchMatch(recipe, "eierspatzle"), "recipe");
  assert.equal(Studio.searchMatch(recipe, "Kirschtomaten"), "ingredient");
  assert.equal(Studio.searchMatch(recipe, "Bacon Lauch"), "mixed");
  assert.equal(
    Studio.searchMatch(recipe, "Familie"),
    "match",
    "Tags and descriptions are not mislabeled as recipe-name matches",
  );
  assert.equal(
    Studio.searchMatch(recipe, "creme fraiche"),
    "match",
    "Fuzzy backend results must not be mislabeled as exact title or ingredient matches",
  );
});
test("quick search converts kitchen units accurately without guessing density", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Studio.convertMeasurementQuery("250 g to oz"))), {
    amount: 250,
    sourceUnit: "g",
    converted: 8.8185,
    targetUnit: "oz",
    family: "mass",
  });
  assert.equal(Studio.convertMeasurementQuery("1 cup in ml").converted, 236.5882);
  assert.equal(Studio.convertMeasurementQuery("1 1/2 cups to ml").converted, 354.8824);
  assert.equal(Studio.convertMeasurementQuery("1 fl oz to ml").converted, 29.5735);
  assert.equal(Studio.convertMeasurementQuery("1/2 tbsp in ml").converted, 7.3934);
  assert.equal(Studio.convertMeasurementQuery("180 °C to °F").converted, 356);
  assert.equal(Studio.convertMeasurementQuery("1,5 kg nach g").converted, 1500);
  assert.equal(Studio.convertMeasurementQuery("250 g to ml").unsupported, "density-required");
  assert.equal(Studio.convertMeasurementQuery("2 handfuls to grams"), null);
  assert.equal(Studio.convertMeasurementQuery("-3 oz to g"), null);
});
test("structured Mealie ingredient quantity and unit override legacy display text", () => {
  const row = {
    display: "falsche Anzeige 100 g",
    quantity: 2,
    unit: { name: "kg" },
    food: { name: "Kartoffeln" },
  };
  assert.equal(Studio.parseIngredient(row).quantity, 2000);
  assert.equal(Studio.parseIngredient(row).label, "Kartoffeln");
  assert.equal(
    Studio.recommendation(
      { ...recipe("A", []), recipeIngredient: [row] },
      {},
      [{ name: "Kartoffeln", amount: 2.5, unit: "kg" }],
      {},
    ).available,
    1,
  );
});
test("pantry matching is strict enough to not claim tomato sauce equals tomatoes", () => {
  const r = recipe("A", ["300 g Tomaten"]);
  const res = Studio.recommendation(r, {}, [{ name: "Tomatensauce", amount: 900, unit: "g" }], {});
  assert.equal(res.available, 0);
  assert.equal(
    Studio.shoppingNeeds([r], [{ name: "Tomatensauce", amount: 900, unit: "g" }])[0].needed,
    300,
  );
});
test("unverified spoons cannot be claimed fully available by grams", () => {
  const r = recipe("A", ["2 EL Olivenöl"]);
  const result = Studio.recommendation(r, {}, [{ name: "Olivenöl", amount: 300, unit: "g" }], {});
  assert.equal(result.available, 0);
  assert.equal(result.unknown, 1);
  assert.equal(Studio.shoppingNeeds([r], [])[0].needed, null);
});
test("household recipe scaling works in both directions", () => {
  const r = recipe("A", ["800 g Mehl"], 25, 4);
  assert.equal(Studio.shoppingNeeds([r], [], { people: 2 })[0].needed, 400);
  assert.equal(Studio.shoppingNeeds([r], [], { people: 8 })[0].needed, 1600);
});
test("multiple pantry jars accumulate but expired jars never count", () => {
  const r = recipe("A", ["700 g Tomaten"]);
  const pantry = [
    { name: "Tomaten", amount: 400, unit: "g" },
    { name: "Tomaten", amount: 400, unit: "g" },
    { name: "Tomaten", amount: 200, unit: "g", expires: "2020-01-01" },
  ];
  assert.equal(Studio.recommendation(r, {}, pantry, {}).available, 1);
  assert.equal(Studio.shoppingNeeds([r], pantry)[0], undefined);
});

test("localized Mealie durations preserve display text and enforce conservative time budgets", () => {
  assert.equal(Studio.durationMinutes("25 – 30 Minuten"), 30);
  assert.equal(Studio.durationMinutes("35 min, fertig in 1 h 55 min"), 115);
  assert.equal(Studio.durationMinutes("40 Minuten Zubereitungszeit, 40 Minuten Backzeit"), 80);
  assert.equal(Studio.durationMinutes("1 Stunde 30 Minuten"), 90);
  assert.equal(Studio.durationMinutes("30"), 30);
  assert.equal(Studio.durationMinutes("35 min, ready in 1 h 55 min"), 115);
  assert.equal(Studio.durationMinutes("Zeit nach Gefühl"), null);
  assert.equal(Studio.formatTime("25 – 30 Minuten"), "25 – 30 Minuten");
  assert.equal(Studio.formatTime("30", "en"), "30 min");
  assert.equal(Studio.formatTime(30, "de"), "30 min");
  assert.equal(Studio.formatTime("30", "de"), "30 min");
  const ranged = recipe("Range", ["200 g Nudeln"], "25 – 30 Minuten");
  const unknown = recipe("Unknown", ["200 g Reis"], "Zeit nach Gefühl");
  assert.deepEqual(
    Studio.suggest([ranged, unknown], { maxMinutes: 25 }, [], {}).map((x) => x.slug),
    ["Unknown"],
  );
});

test("explicit people yield provides a serving basis while piece yield never does", () => {
  const people = recipe("People", ["400 g Nudeln"], 30, 0);
  people.recipeYieldQuantity = 2;
  people.recipeYield = "Personen";
  const cake = recipe("Cake", ["400 g Mehl"], 30, 0);
  cake.recipeYieldQuantity = 20;
  cake.recipeYield = "Stücke";
  assert.equal(Studio.recipeServings(people), 2);
  assert.equal(Studio.recipeServings(cake), null);
  assert.equal(
    Studio.audit(people).problems.some((problem) => problem.field === "servings"),
    false,
  );
  assert.equal(
    Studio.audit(cake).problems.some((problem) => problem.field === "servings"),
    true,
  );
  assert.equal(Studio.shoppingNeeds([people], [], { people: 4 })[0].quantity, 800);
  assert.equal(Studio.shoppingNeeds([cake], [], { people: 4 })[0].quantity, 400);
  const ranked = Studio.recommendation(people, { people: 2 }, [], {});
  assert.equal(ranked.servings, 2);
  assert.ok(
    ranked.reasons.some(
      (r) =>
        r.key === "studioReasonServingsBase" &&
        r.values.servings === 2 &&
        r.plural === true &&
        r.values.count === 2,
    ),
  );
});
test("Kochinspo sorts single ingredient lines into meat, fish and vegetarian", () => {
  const style = (line) =>
    ["meat", "fish", "vegetarian"]
      .filter((mealStyle) => Studio.suggest([recipe(line, [line])], { mealStyle }).length)
      .join(",");
  const expected = {
    meat: [
      "500 g Gehacktes, halb und halb",
      "500 g Gehacktes (gemischt)",
      "2 Steaks",
      "Hüftsteak",
      "Salsiccia",
      "Gyros",
      "500 g Wild, gewürfelt",
      "Hähnchenbrust, gewürzt",
      "Hähnchenschenkel (in Sojasauce mariniert)",
      "Lachsschinken",
      "Rinderbrühe",
      "200 g Putensteak",
      "Hähnchenbrust",
      "Hühnerbrühe",
      "Rinderhackfleisch",
      "Lammschulter",
      "Lammkoteletts",
      "Lammrücken",
      "Lammhack",
      "Hackbällchen",
      "Wildschweinkeule",
      "Hirschgulasch",
      "Rehrücken",
      "Kaninchen",
      "Geflügelleber",
      "Kasseler",
      "Rumpsteak",
      "Leberkäse",
      "500 g Gehacktes",
      "Weihnachtsgans",
      "Entenbrust",
      "Wildfond",
      "lamb shoulder",
      "pork sausage",
      "beef mince",
      "500 g Wild",
      "Speckwürfel",
      "Schweinefilet",
      "Putenschnitzel",
    ],
    fish: [
      "2 tuna steaks",
      "Thunfischsteak",
      "Pangasiusfilet",
      "crabmeat",
      "Miesmuscheln",
      "Jakobsmuscheln",
      "Seelachs",
      "Meeresfrüchte",
      "Thunfisch",
      "Tintenfisch",
      "Räucheraal",
      "Garnelen",
      "Wildlachs",
      "cod fillet",
      "crab meat",
      "Rotbarsch",
      "Flusskrebse",
    ],
    // Condiments made from fish are no fish dish alone, yet stay animal products.
    "": ["Fischsauce", "Austernsauce", "2 EL Austernsauce", "1 EL Garnelenpaste"],
    vegetarian: [
      "1 TL Hirschhornsalz",
      "1 TL Steakpfeffer",
      "1 EL Steakgewürz",
      "1 Blumenkohl, in Steaks geschnitten",
      "2 Sellerie-Steaks",
      "2 EL Tamarindenpaste",
      "2 tbsp tamarind paste",
      "200 g gooseberries",
      "1 TL Geflügelgewürz",
      "1 Pck. Hähnchengewürz",
      "1 Beyond Meat Burger",
      "1 cup coconut meat",
      "4 vegane Mühlen Frikadellen",
      "100 ml Lambrusco",
      "800 g Kürbisfleisch (Hokkaido)",
      "200 g Mangofleisch",
      "1 Parmesan rind",
      "finely grated rind of 1 lemon",
      "grated rind of 1 orange",
      "1 lb vegan ground beef",
      "1 lb plant-based ground beef",
      "250 g Hackfleisch (vegan)",
      "250 g Hack, vegan",
      "2 vegetarische Rügenwalder Bratwürste",
      "200 g Austernseitlinge",
      "200 g Austern-Pilze",
      "2 cups wild arugula",
      "Wild Brokkoli",
      "3 EL gehacktes Basilikum",
      "Sojasauce",
      "1 TL chicken seasoning",
      "4 Fleischtomaten",
      "Fruchtfleisch von 1 Mango",
      "Kokosfleisch",
      "Kürbisfruchtfleisch",
      "2 Hühnereier",
      "1 Entenei",
      "vegane Bratwurst",
      "Erbsenprotein Hack",
      "Sojahack",
      "Austernpilze",
      "Muschelnudeln",
      "Parmesanrinde",
      "Wildreis",
      "wild rice",
      "lemon rind",
      "Flachssamen",
      "Flammkuchenteig",
      "Clementine",
      "Nudeln al dente",
      "Petersilie, gehackt",
      "gehackte Mandeln",
      "Schmetterlingsnudeln",
      "Feldsalat",
      "lamb's lettuce",
      "Blumenkohlsteak",
      "cauliflower steaks",
      "beefsteak tomatoes",
      "Auberginenkaviar",
      "wild garlic",
      "Grünkern",
      "Tofu",
      "minced garlic",
      "Saal",
    ],
  };
  for (const [want, lines] of Object.entries(expected))
    for (const line of lines) assert.equal(style(line), want, line);
});
test("Kochinspo keeps eggs and dairy out of vegan suggestions but not plant drinks", () => {
  const vegan = (line) => Studio.suggest([recipe(line, [line])], { mealStyle: "vegan" }).length > 0;
  for (const line of [
    "vegane Butter",
    "200 ml Hafer Sahne",
    "200 ml Hafer-Sahne",
    "200 ml pflanzliche Sahne",
    "200 ml Kokosrahm",
    "200 ml Hafer Rahm",
    "400 ml coconut milk",
    "2 EL peanut butter",
    "200 ml oat milk",
    "Butternut-Kürbis",
  ])
    assert.equal(vegan(line), true, line);
  for (const line of [
    "2 Eiweiß",
    "250 g Eiernudeln",
    "2 Wachteleier",
    "2 Eigelb",
    "4 Eier",
    "100 g Butter",
    "200 ml Sahne",
    "200 g Sauerrahm",
    "200 ml Schlagrahm",
    "100 g saure Sahne",
    "150 g Rahm",
    "200 ml Kaffeerahm",
  ])
    assert.equal(vegan(line), false, line);
});
test("Kochinspo judges the product as written, not the alternative or a dairy label", () => {
  const style = (line) =>
    ["meat", "fish", "vegetarian", "vegan"]
      .filter((mealStyle) => Studio.suggest([recipe(line, [line])], { mealStyle }).length)
      .join(",");
  const expected = {
    meat: [
      "100 g Speck (vegetarisch: Räuchertofu)",
      "500 g Hähnchenbrust oder Tofu",
      "400 g Rinderhack (oder Sojagranulat)",
      "4 Nackensteaks",
      "4 Minutensteaks",
      "2 Filetsteaks",
      "2 Wildenten",
      "4 Wachteln",
      "1 Hase",
      "1 lb brisket",
      "2 Rib-Eye Steaks",
      "500 g Hähnchenschenkel, gewürzt",
    ],
    // A condiment alone is no fish dish: neither meat, fish nor vegetarian.
    "": ["2 EL Fischsauce (vegan: Sojasauce)", "1 tbsp Worcestershire sauce"],
    vegetarian: [
      "50 g Parmesan (vegetarisch)",
      "125 g Mozzarella (vegetarisch)",
      "250 g High Protein Quark",
      "1 Protein-Joghurt",
      "1 EL Honig (vegan: Agavendicksaft)",
      "50 g vegetarischer Hartkäse",
    ],
    "vegetarian,vegan": [
      "100 g Cashewkäse",
      "1 TL Fleischgewürz",
      "4 Gewürzgurken",
      "250 g Hackfleisch (vegan)",
    ],
  };
  for (const [want, lines] of Object.entries(expected))
    for (const line of lines) assert.equal(style(line), want, line);
});
test("Kochinspo fish style needs a fish dish and never accepts meat", () => {
  const dish = (slug, ingredients, tags = [], categories = []) => ({
    ...recipe(slug, ingredients, 30, 2),
    tags: tags.map((name) => ({ name })),
    recipeCategory: categories.map((name) => ({ name })),
  });
  const styles = (item) =>
    ["meat", "fish", "vegetarian"]
      .filter((mealStyle) => Studio.suggest([item], { mealStyle }).length)
      .join(",");
  for (const sauce of ["1 EL Worcestersauce", "2 EL Austernsauce", "1 EL Fischsauce"])
    assert.equal(
      styles(dish("Rinderfilet", ["800 g Rinderfilet", sauce], [], ["Rindfleisch"])),
      "meat",
      sauce,
    );
  assert.equal(
    styles(dish("Rinderfilet", ["800 g Rinderfilet"], ["Fisch"], ["Rindfleisch"])),
    "meat",
  );
  assert.equal(styles(dish("Surf and Turf", ["4 Garnelen", "2 Rumpsteak"])), "meat");
  assert.equal(styles(dish("Lachs", ["400 g Lachs", "1 EL Worcestersauce"])), "fish");
  assert.equal(styles(dish("Puttanesca", ["400 g Spaghetti", "6 Sardellen"])), "fish");
  assert.equal(styles(dish("Linsen", ["200 g Linsen"], ["fleischlos"])), "vegetarian");
  assert.equal(styles(dish("Lentils", ["200 g lentils"], ["Meat-free"])), "vegetarian");
  assert.equal(styles(dish("Fischtopf", ["500 ml Fischfond"], [], ["Fischgerichte"])), "fish");
});
test("Kochinspo selects a time choice for every saved limit", () => {
  assert.deepEqual([...Studio.DISCOVER_MINUTES], [20, 35, 50, 80]);
  assert.equal(Studio.discoverMinutes(40), 50);
  assert.equal(Studio.discoverMinutes(undefined), 50);
  assert.equal(Studio.discoverMinutes(35), 35);
  assert.equal(Studio.discoverMinutes(10), 20);
  assert.equal(Studio.discoverMinutes(240), 80);
});
test("Kochinspo keeps every option of a line and named cheeses out of plant diets", () => {
  const style = (line) =>
    ["meat", "vegetarian", "vegan"]
      .filter((mealStyle) => Studio.suggest([recipe(line, [line])], { mealStyle }).length)
      .join(",");
  for (const line of [
    "500 ml Gemüse- oder Hühnerbrühe",
    "500 ml Gemüse- oder Fleischbrühe",
    "4 cups vegetable or chicken stock",
    "1 cup vegetable or chicken broth",
  ])
    assert.equal(style(line), "meat", line);
  for (const line of [
    "200 g Feta",
    "100 g Gouda, gerieben",
    "250 g Ricotta",
    "250 g Mascarpone",
    "1 cup cheddar",
    "200 g Schmand",
    "200 g Sauerrahm",
    "200 ml Schlagrahm",
    "200 g Crème fraîche",
    "2 tbsp ghee",
    "100 g Skyr",
    "200 g Schlagsahne",
    "200 g Feta- oder Hirtenkäse",
  ])
    assert.equal(style(line), "vegetarian", line);
  assert.equal(style("400 ml Kokosmilch"), "vegetarian,vegan");
  assert.equal(style("200 ml Hafersahne"), "vegetarian,vegan");
  for (const line of [
    "500 ml Pflanzenmilch",
    "200 ml Pflanzensahne",
    "400 ml Kokosnussmilch",
    "200 ml Haferkochsahne",
    "500 ml Haselnussmilch",
    "500 ml Hanfmilch",
    "150 g Lupinenjoghurt",
    "200 ml Kokos-Schlagsahne",
  ])
    assert.equal(style(line), "vegetarian,vegan", line);
  assert.equal(style("200 ml Kondensmilch"), "vegetarian");
});
test("ingredient amounts accept fractions, mixed numbers and unicode fractions", () => {
  const parse = (text) => Studio.parseIngredient(text);
  assert.equal(parse("1/3 TL Salz").quantity, 0.333);
  assert.equal(parse("1/3 TL Salz").label, "Salz");
  const mixed = parse("1 1/2 kg Ochsenbacke");
  assert.equal(mixed.quantity, 1500);
  assert.equal(mixed.unit, "g");
  assert.equal(mixed.label, "Ochsenbacke");
  assert.equal(parse("½ l Milch").quantity, 500);
  assert.equal(parse("1½ kg Mehl").quantity, 1500);
  assert.equal(parse("1,5 kg Mehl").quantity, 1500);
  assert.equal(parse("2-3 Eier").quantity, 3);
});
test("grocery list keeps counting words as units, merges notes, rounds pieces and files foods by aisle", () => {
  const r = recipe(
    "G",
    [
      "1 Handvoll Basilikum",
      "2 Scheiben Sauerteigbrot",
      "1/2 Zwiebel",
      "1/2 Zwiebel",
      "1/2 Knoblauchzehe",
      "1 Knoblauchzehen, fein gehackt",
      "200 g Feta",
      "300 g Hähnchenbrust",
      "1/2 kg Ochsenbacke",
      "200 ml Rotwein",
      "1 Knollen Sellerie",
    ],
    25,
    2,
  );
  const list = Studio.shoppingNeeds([r], []);
  const row = (name) => list.find((x) => x.name === name);
  assert.deepEqual([row("Basilikum").needed, row("Basilikum").unit], [1, "Handvoll"]);
  assert.deepEqual([row("Sauerteigbrot").needed, row("Sauerteigbrot").unit], [2, "Scheiben"]);
  assert.equal(row("Zwiebel").needed, 1);
  assert.equal(row("Zwiebel").unit, "stück");
  assert.equal(list.filter((x) => /Knoblauch/.test(x.name)).length, 1);
  assert.equal(row("Ochsenbacke").needed, 500);
  assert.equal(row("Feta").category, "chilled");
  assert.equal(row("Hähnchenbrust").category, "protein");
  assert.equal(row("Ochsenbacke").category, "protein");
  assert.equal(row("Rotwein").category, "pantry");
  assert.equal(row("Sellerie").category, "produce");
});

test("shopping aisles recognise German compound food names", () => {
  const names = {
    Weizenmehl: "pantry",
    Vollkornbrot: "pantry",
    Basmatireis: "pantry",
    Vollmilch: "chilled",
    Schlagsahne: "chilled",
    Bratwurst: "protein",
    Kalbfleisch: "protein",
    Meersalz: "spices",
    Puderzucker: "spices",
    Sesamöl: "spices",
    Balsamicoessig: "spices",
    Weinessig: "spices",
    Weintrauben: "produce",
  };
  const r = recipe(
    "H",
    Object.keys(names).map((n) => `1 Stück ${n}`),
    25,
    2,
  );
  const list = Studio.shoppingNeeds([r], []);
  for (const [n, aisle] of Object.entries(names))
    assert.equal(list.find((x) => x.name === n)?.category, aisle, n);
});

test("shopping aisles keep Schwein, Zuckerschoten, Pfefferminze, Gewürzgurken and broths out of the wrong aisle", () => {
  const names = {
    Schwein: "protein",
    Wildschwein: "protein",
    Rotwein: "pantry",
    Zuckerschoten: "produce",
    Pfefferminze: "produce",
    Gewürzgurken: "pantry",
    Gemüsebrühe: "pantry",
    Rinderbrühe: "pantry",
    Hühnerbrühe: "pantry",
    Gemüsefond: "pantry",
    Kalbsfond: "pantry",
    Hühnerfond: "pantry",
    Fischfond: "pantry",
    Brühwürfel: "pantry",
    Gemüsebrühepulver: "pantry",
    Gemüsebrühwürfel: "pantry",
    Zucker: "spices",
    Pfeffer: "spices",
    Gewürzmischung: "spices",
  };
  const r = recipe(
    "K",
    Object.keys(names).map((n) => `1 Stück ${n}`),
    25,
    2,
  );
  const list = Studio.shoppingNeeds([r], []);
  for (const [n, aisle] of Object.entries(names))
    assert.equal(list.find((x) => x.name === n)?.category, aisle, n);
});

test("counting-unit spellings merge into one row and fractions round up", () => {
  const r = recipe(
    "Z",
    ["3 Zehen Knoblauch", "2 Knoblauchzehen", "0,5 Handvoll Basilikum", "1 Zweig Rosmarin"],
    25,
    2,
  );
  const list = Studio.shoppingNeeds([r], []);
  const garlic = list.filter((x) => /Knoblauch/.test(x.name));
  assert.equal(garlic.length, 1);
  assert.deepEqual([garlic[0].name, garlic[0].needed, garlic[0].unit], ["Knoblauch", 5, "Zehen"]);
  const basil = list.find((x) => x.name === "Basilikum");
  assert.deepEqual([basil.needed, basil.unit], [1, "Handvoll"]);
});

test("the kid-friendly bonus applies to German and English family tags", () => {
  const withTag = (id, name) => ({ ...recipe(id, ["200 g Nudeln"]), tags: [{ name }] });
  for (const name of ["familienfreundlich", "family-friendly", "kinderfreundlich", "mild"]) {
    const [match] = Studio.suggest([withTag("a", name)], { kidFriendly: true });
    assert.ok(
      match.reasons.some((reason) => reason.key === "studioReasonFamilyFriendly"),
      `${name} counts as kid friendly`,
    );
  }
  const [other] = Studio.suggest([withTag("b", "schnell")], { kidFriendly: true });
  assert.ok(!other.reasons.some((reason) => reason.key === "studioReasonFamilyFriendly"));
});

test("fifth and sixth unicode fractions scale like their neighbours", () => {
  assert.equal(Studio.scaleIngredient("⅕ Tasse Zucker", 4, 2), "⅖ Tasse Zucker");
  assert.equal(Studio.scaleIngredient("⅙ Tasse Mehl", 6, 2), "½ Tasse Mehl");
  assert.equal(Studio.scaleIngredient("⅖ Tasse Milch", 4, 2), "⅘ Tasse Milch");
  assert.equal(Studio.scaleIngredient("1⅗ Tassen Wasser", 2, 2), "1⅗ Tassen Wasser");
});

test("scaled amounts read like a kitchen: rounding, glyph fractions, unit agreement", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("200 g Butter oder Margarine", 5, 3), "330 g Butter oder Margarine");
  assert.equal(s("200 g Butter", 1, 3), "65 g Butter");
  assert.equal(s("2,5 EL Olivenöl", 5, 3), "4¼ EL Olivenöl");
  assert.equal(s("2,5 EL Olivenöl", 1, 3), "¾ EL Olivenöl");
  assert.equal(s("1 Prise Pfeffer", 5, 3), "1⅔ Prisen Pfeffer");
  assert.equal(s("1 Prise Pfeffer", 1, 3), "⅓ Prise Pfeffer");
  assert.equal(s("1-2 Zwiebeln", 5, 3), "1⅔-3⅓ Zwiebeln");
  assert.equal(s("5/6 TL Salz", 2, 1), "1⅔ TL Salz");
  assert.equal(s("2 1/2 Tassen Mehl", 1, 3), "¾ Tasse Mehl");
  assert.equal(s("1 Tasse Mehl", 3, 2), "1½ Tassen Mehl");
  assert.equal(s("2 Tassen Mehl", 1, 2), "1 Tasse Mehl");
  assert.equal(s("2 Eier", 3, 2), "3 Eier");
  assert.equal(s("2 Eier", 1, 2), "1 Ei");
  assert.equal(s("1 Zehe Knoblauch", 3, 1), "3 Zehen Knoblauch");
  assert.equal(s("1 Bund Petersilie", 3, 1), "3 Bund Petersilie");
  // Small amounts are never rounded up: below the smallest step they stay exact, fractions halve to eighths.
  assert.equal(s("0,1 g Safran", 1, 3), "0,033 g Safran");
  assert.equal(s("0,1 g Safran", 4, 2), "0,2 g Safran");
  assert.equal(s("0,3 g Safran", 2, 4), "0,15 g Safran");
  assert.equal(s("0,02 kg Hefe", 1, 2), "0,01 kg Hefe");
  assert.equal(s("¼ TL Cayenne", 1, 2), "⅛ TL Cayenne");
  assert.equal(s("1/4 tsp cayenne", 1, 2, "en"), "⅛ tsp cayenne");
  assert.equal(s("1/3 cup sugar", 1, 2, "en"), "⅙ cup sugar");
  assert.equal(s("0,25 TL Salz", 1, 2), "⅛ TL Salz");
  assert.equal(s("0,1 TL Salz", 1, 4), "0,025 TL Salz");
  assert.equal(s("0,01 g Vanille", 1, 4), "0,0025 g Vanille");
  // Agreement sees through punctuation and keeps an all-caps word in caps.
  assert.equal(s("2 Tassen, gestrichen", 1, 2), "1 Tasse, gestrichen");
  assert.equal(s("2 EGGS", 1, 2, "en"), "1 EGG");
  assert.equal(s("2 Tassen. Mehl", 1, 4), "½ Tasse. Mehl");
  // Below one, the grid never moves an amount by more than 15 %: it stays exact instead.
  assert.equal(s("⅕ TL Zimt", 1, 3), "0,067 TL Zimt");
  assert.equal(s("0,3 TL Zimt", 1, 4), "0,075 TL Zimt");
  assert.equal(s("1 EL Öl", 1, 12), "0,083 EL Öl");
  assert.equal(s("⅙ cup oil", 1, 2, "en"), "0.083 cup oil");
  assert.equal(s("1 Prise Salz", 1, 10), "0,1 Prise Salz");
  assert.equal(s("1 Prise Salz", 1, 8), "⅛ Prise Salz");
  assert.equal(s("0,5 l Milch", 1, 7), "0,071 l Milch");
  assert.equal(s("0,5 l Milch", 1, 4), "0,13 l Milch");
  assert.equal(s("1-2 TL Salz", 1, 6), "0,17-0,33 TL Salz");
  assert.equal(s("1 to 2 cups milk", 1, 6, "en"), "0.17 to 0.33 cup milk");
  assert.equal(s("1-2 TL Salz", 1, 4), "¼-½ TL Salz");
  assert.equal(s("1/16 TL Salz", 1, 8), "0,0078 TL Salz");
  assert.equal(s("1,2 g Safran", 5, 3, "en"), "2 g Safran");
  assert.equal(s("2.5 g Salt", 5, 3, "en"), "4 g Salt");
  assert.equal(s("2 cups flour", 3, 2, "en"), "3 cups flour");
  assert.equal(s("2 cups flour", 1, 2, "en"), "1 cup flour");
  assert.equal(s("1 clove garlic", 3, 1, "en"), "3 cloves garlic");
  assert.equal(s("2 eggs", 1, 2, "en"), "1 egg");
  assert.equal(s("1 pinch salt", 5, 3, "en"), "1⅔ pinches salt");
  assert.equal(s("¼ l Milch", 6, 2), "¾ l Milch");
  assert.equal(s("2 Eier", 2, 2), "2 Eier");
  assert.equal(s("1 Tassen Mehl", 2, 2), "1 Tassen Mehl");
  // Agreement follows the amount as shown: a raw 1.05 that reads "1" stays singular.
  assert.equal(s("1 Tasse Mehl", 21, 20), "1 Tasse Mehl");
  assert.equal(s("1 Ei", 21, 20), "1 Ei");
  assert.equal(s("1 Zehe Knoblauch", 9, 8), "1 Zehe Knoblauch");
  assert.equal(s("1 cup flour", 11, 10, "en"), "1 cup flour");
  assert.equal(s("2-4 Eier", 1, 4), "½-1 Ei");
  assert.equal(s("2 Tassen Mehl", 4, 3), "2⅔ Tassen Mehl");
});
test("English ingredient units parse, merge and group like the German ones", () => {
  const rows = [
    "1 tbsp olive oil",
    "2 tsp salt",
    "1 pinch of salt",
    "1 handful basil leaves",
    "1 garlic clove, sliced",
    "2 garlic cloves, finely chopped",
    "3 sprigs rosemary",
    "2 slices white bread",
    "4 rashers bacon",
    "250 g all-purpose flour",
    "800 ml chicken stock",
    "250 g ground pork",
    "60 g wafer-thin sliced ham",
    "1 red bell pepper",
    "Salt and black pepper",
  ];
  const list = Studio.shoppingNeeds(
    [recipe("a", rows), recipe("b", ["Salt and black pepper", "2 garlic cloves"])],
    [],
    { people: 2 },
  );
  const by = (name) => list.find((x) => x.name.toLowerCase() === name);
  assert.equal(by("olive oil").needed, null);
  assert.equal(by("olive oil").unit, "el");
  assert.equal(by("salt").unit, "tl");
  assert.equal(by("salt").needed, null);
  assert.deepEqual([by("garlic").needed, by("garlic").unit], [5, "cloves"]);
  assert.deepEqual([by("rosemary").needed, by("rosemary").unit], [3, "sprigs"]);
  assert.deepEqual([by("white bread").needed, by("white bread").unit], [2, "slices"]);
  assert.deepEqual([by("bacon").needed, by("bacon").unit], [4, "rashers"]);
  assert.deepEqual([by("basil leaves").needed, by("basil leaves").unit], [1, "handful"]);
  assert.equal(list.filter((x) => x.name === "Salt and black pepper").length, 1);
  assert.equal(list.filter((x) => /^garlic/.test(x.name)).length, 1);
  assert.equal(
    list.some((x) => /^(tbsp|tsp|pinch|handful|slices?)\b/i.test(x.name)),
    false,
  );
  assert.equal(by("all-purpose flour").category, "pantry");
  assert.equal(by("chicken stock").category, "pantry");
  assert.equal(by("bacon").category, "protein");
  assert.equal(by("ground pork").category, "protein");
  assert.equal(by("wafer-thin sliced ham").category, "protein");
  assert.equal(by("red bell pepper").category, "produce");
  assert.equal(by("salt and black pepper").category, "spices");
});
test("identical German lines without an amount merge into one row", () => {
  const rows = ["Salz und schwarzer Pfeffer"];
  const list = Studio.shoppingNeeds([recipe("a", rows), recipe("b", rows), recipe("c", rows)]);
  assert.equal(list.filter((x) => x.name === "Salz und schwarzer Pfeffer").length, 1);
});
test("scaled amounts agree with more nouns, including German compounds", () => {
  assert.equal(Studio.scaleIngredient("2 Knoblauchzehen", 1, 4), "½ Knoblauchzehe");
  assert.equal(Studio.scaleIngredient("1 Knoblauchzehe", 4, 1), "4 Knoblauchzehen");
  assert.equal(
    Studio.scaleIngredient("4 Scheiben Frühstücksspeck", 1, 4),
    "1 Scheibe Frühstücksspeck",
  );
  assert.equal(Studio.scaleIngredient("1 Zwiebel", 3, 1), "3 Zwiebeln");
  assert.equal(Studio.scaleIngredient("2 Zweige Thymian", 1, 4), "½ Zweig Thymian");
  assert.equal(Studio.scaleIngredient("2 Hähnchenbrustfilets", 1, 2), "1 Hähnchenbrustfilet");
  assert.equal(Studio.scaleIngredient("1 Limette", 4, 1), "4 Limetten");
  assert.equal(Studio.scaleIngredient("2 KNOBLAUCHZEHEN", 1, 2), "1 KNOBLAUCHZEHE");
  assert.equal(Studio.scaleIngredient("1 onion", 3, 1, "en"), "3 onions");
  assert.equal(Studio.scaleIngredient("2 slices bread", 1, 2, "en"), "1 slice bread");
  assert.equal(Studio.scaleIngredient("1 sprig thyme", 3, 1, "en"), "3 sprigs thyme");
  assert.equal(Studio.scaleIngredient("1 clove garlic", 3, 1, "en"), "3 cloves garlic");
  assert.equal(Studio.scaleIngredient("2 tablespoons oil", 1, 2, "en"), "1 tablespoon oil");
  assert.equal(Studio.scaleIngredient("1 egg", 4, 1, "en"), "4 eggs");
});
test("English aisle words do not catch German or unrelated foods", () => {
  const by = (line) => Studio.shoppingNeeds([recipe("x", [line])])[0];
  assert.equal(by("200 g Beeren").category, "produce");
  assert.equal(by("300 g Beerenmischung").category, "produce");
  assert.equal(by("1 eggplant").category, "produce");
  assert.equal(by("2 eggs").category, "chilled");
  assert.equal(by("1 pack graham crackers").category, "pantry");
  assert.equal(by("1 cup pepperoni").category, "protein");
  assert.equal(by("1 tsp peppermint").category, "produce");
  assert.equal(by("1 cup sugar snap peas").category, "produce");
  assert.equal(by("1 jalapeno pepper").category, "produce");
  assert.equal(by("1 red pepper").category, "produce");
  assert.equal(by("1 tsp pepper").category, "spices");
  assert.equal(by("1 tsp ground pepper").category, "spices");
  assert.equal(by("salt and pepper").category, "spices");
  assert.equal(by("1 tsp black pepper").category, "spices");
  assert.equal(by("2 tbsp brown sugar").category, "spices");
  assert.equal(by("2 minced garlic").category, "produce");
  assert.equal(by("200 g green beans").category, "produce");
  assert.equal(by("200 g bean sprouts").category, "produce");
  assert.equal(by("2 peppers and onions").category, "produce");
  assert.equal(by("1 roll aluminum foil").category, "produce");
  assert.equal(by("2 tbsp olive oil").category, "spices");
});
test("whole cloves stay a spice row while garlic cloves are a count unit", () => {
  const rows = Studio.shoppingNeeds([recipe("x", ["4 whole cloves"])]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "whole cloves");
  assert.equal(rows[0].quantity, 4);
  assert.equal(rows[0].category, "spices");
  const garlic = Studio.shoppingNeeds([
    recipe("y", ["2 garlic cloves", "1 clove garlic", "3 cloves of garlic"]),
  ]);
  assert.equal(garlic.length, 1);
  assert.equal(garlic[0].name, "garlic");
  assert.equal(garlic[0].quantity, 6);
});
test("German compound plurals agree on every counted tail", () => {
  assert.equal(Studio.scaleIngredient("2 Rosmarinzweige", 1, 2), "1 Rosmarinzweig");
  assert.equal(Studio.scaleIngredient("1 Rosmarinzweig", 2, 1), "2 Rosmarinzweige");
  assert.equal(Studio.scaleIngredient("2 Knoblauchzehen", 1, 2), "1 Knoblauchzehe");
  assert.equal(Studio.scaleIngredient("2 Brotscheiben", 1, 2), "1 Brotscheibe");
  assert.equal(Studio.scaleIngredient("2 Gemüsezwiebeln", 1, 2), "1 Gemüsezwiebel");
  assert.equal(Studio.scaleIngredient("2 Möhrenkarotten", 1, 2), "1 Möhrenkarotte");
  assert.equal(Studio.scaleIngredient("2 Biolimetten", 1, 2), "1 Biolimette");
  assert.equal(Studio.scaleIngredient("2 Lachsfilets", 1, 2), "1 Lachsfilet");
});

test("German singular and plural of the same food share one grocery row in the natural form", () => {
  const list = Studio.shoppingNeeds(
    [
      recipe("A", ["1 Ei", "1 Zwiebel", "1 Tomate", "1 Kartoffel", "1 Zitrone", "Eigelb"]),
      recipe("B", [
        "4 Eier",
        "2 Zwiebeln",
        "3 Tomaten",
        "4 Kartoffeln",
        "2 Zitronen",
        "Tomatenmark",
      ]),
    ],
    [],
  );
  const find = (name) => list.find((x) => x.name === name);
  assert.deepEqual([find("Eier")?.needed, find("Eier")?.unit], [5, "stück"]);
  assert.equal(find("Zwiebeln")?.needed, 3);
  assert.equal(find("Tomaten")?.needed, 4);
  assert.equal(find("Kartoffeln")?.needed, 5);
  assert.equal(find("Zitronen")?.needed, 3);
  assert.equal(list.filter((x) => /^Ei/.test(x.name)).length, 2, "Eier and Eigelb stay apart");
  assert.ok(find("Eigelb") && find("Tomatenmark"), "different foods are not merged");
  assert.equal(Studio.shoppingNeeds([recipe("C", ["1 Ei"])], [])[0].name, "Ei");
});

test("German count words before the food become the unit, not part of the food", () => {
  const list = Studio.shoppingNeeds(
    [
      recipe("K", [
        "4 Scheiben Knäckebrot",
        "1 Zweig Rosmarin",
        "2 Becher Joghurt",
        "1 Glas Gurken",
        "3 Gläser Oliven",
        "2 Stück Butter",
        "1 Dose Mais",
        "2 Packungen Nudeln",
        "1 Bund Petersilie",
        "2 Stangen Sellerie",
      ]),
    ],
    [],
  );
  const got = Object.fromEntries(list.map((x) => [x.name, [x.needed, x.unit]]));
  assert.deepEqual(got.Knäckebrot, [4, "Scheiben"]);
  assert.deepEqual(got.Rosmarin, [1, "Zweig"]);
  assert.deepEqual(got.Joghurt, [2, "Becher"]);
  assert.deepEqual(got.Gurken, [1, "Glas"]);
  assert.deepEqual(got.Oliven, [3, "Gläser"]);
  assert.deepEqual(got.Butter, [2, "stück"]);
  assert.deepEqual(got.Mais, [1, "Dose"]);
  assert.deepEqual(got.Nudeln, [2, "Packungen"]);
  assert.deepEqual(got.Petersilie, [1, "Bund"]);
  assert.deepEqual(got.Sellerie, [2, "Stangen"]);
  // A linked food without a unit keeps the count word in its name, so the same rule applies to it.
  const linked = Studio.shoppingNeeds(
    [
      {
        name: "L",
        recipeServings: 2,
        recipeIngredient: [{ quantity: 4, food: { name: "Scheiben Knäckebrot" } }],
      },
    ],
    [],
  );
  assert.deepEqual(
    [linked[0].name, linked[0].needed, linked[0].unit],
    ["Knäckebrot", 4, "Scheiben"],
  );
  const garlic = Studio.shoppingNeeds([recipe("G", ["2 Knoblauchzehen", "1 Zehe Knoblauch"])], []);
  assert.equal(garlic.length, 1);
});

test("ice cream never merges with eggs or stands in for them in the pantry", () => {
  const rows = Studio.shoppingNeeds(
    [recipe("A", ["2 Eier", "1 Eis"]), recipe("B", ["1 Eiern"])],
    [],
  );
  const eggs = rows.find((x) => x.name === "Eier");
  assert.equal(eggs?.needed, 3);
  assert.ok(
    rows.find((x) => x.name === "Eis"),
    "Eis keeps its own row",
  );
  const stocked = Studio.shoppingNeeds(
    [recipe("A", ["2 Eier"])],
    [{ name: "Eis", amount: 4, unit: "stück" }],
  );
  assert.equal(
    stocked.find((x) => x.name === "Eier")?.needed,
    2,
    "ice cream in stock does not cover eggs",
  );
  assert.equal(
    Studio.pantryCoverage(["2 Eier"], [{ name: "Eis", amount: 4, unit: "stück" }])[0].covered,
    false,
  );
});

test("a linked food with an amount but no unit stays marked as an estimate", () => {
  const linked = (quantity, food, note = "") => ({
    quantity,
    food: { name: food },
    unit: null,
    note,
  });
  const rows = Studio.shoppingNeeds(
    [
      {
        ...recipe("A", []),
        recipeIngredient: [
          linked(200, "Mehl"),
          linked(1, "Salz", "Prise"),
          linked(4, "Scheiben Knäckebrot"),
        ],
      },
    ],
    [],
  );
  const by = (name) => rows.find((x) => x.name === name);
  assert.equal(by("Mehl")?.uncertain, true);
  assert.equal(by("Salz")?.uncertain, true);
  assert.deepEqual(
    [by("Knäckebrot")?.needed, by("Knäckebrot")?.unit, !!by("Knäckebrot")?.uncertain],
    [4, "Scheiben", false],
  );
});

test("compound words ending in a jar word stay one food, with or without the umlaut", () => {
  for (const line of ["2 Weinglaser", "2 Einmachglaser", "2 Senfgläser"]) {
    const row = Studio.shoppingNeeds([recipe("A", [line])], [])[0];
    assert.equal(row.name, line.slice(2), line);
  }
  assert.deepEqual(
    (({ name, unit }) => [name, unit])(
      Studio.shoppingNeeds([recipe("A", ["2 Glaser Honig"])], [])[0],
    ),
    ["Honig", "Gläser"],
  );
});

test("scaling a range handles mixed numbers, fractions, decimals and a repeated unit", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("1 1/2-2 Tassen Mehl", 3, 2), "2¼-3 Tassen Mehl");
  assert.equal(s("1 1/2-2 cups flour", 3, 2, "en"), "2¼-3 cups flour");
  assert.equal(s("1½-2 Tassen Mehl", 3, 2), "2¼-3 Tassen Mehl");
  assert.equal(s("1,5-2,5 EL Öl", 3, 2), "2¼-3¾ EL Öl");
  // The upper bound follows the usual kitchen rounding for grams (375 rounds to 380).
  assert.equal(s("200 g - 250 g Mehl", 3, 2), "300 g - 380 g Mehl");
  assert.equal(s("2-3 Eier", 4, 2), "4-6 Eier");
  assert.equal(s("1 bis 2 Eier", 4, 2), "2 bis 4 Eier");
});

test("scaling reads superscript and subscript fractions", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("¹/₂ Tasse Milch", 2, 1), "1 Tasse Milch");
  assert.equal(s("1 ¹/₂ Esslöffel Öl", 3, 2), "2¼ Esslöffel Öl");
  assert.equal(s("1 ¹/₂ tablespoons oil", 3, 2, "en"), "2¼ tablespoons oil");
});

test("scaling a range without spaces around the bounds or the unit", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("200g-250g Mehl", 3, 2), "300g-380g Mehl");
  assert.equal(s("200g - 250g Mehl", 3, 2), "300g - 380g Mehl");
  assert.equal(s("200g-250g flour", 3, 2, "en"), "300g-380g flour");
  assert.equal(s("1 x 2-3 cm", 4, 2), "1 x 2-3 cm");
  assert.equal(s("2 Knoblauch-Zehen", 4, 2), "4 Knoblauch-Zehen");
  assert.equal(s("1 Knoblauch-Zehe", 4, 2), "2 Knoblauch-Zehen");
  assert.equal(s("2 Knoblauch-zehen", 4, 2), "4 Knoblauch-zehen");
});

test("scaling a range whose unit changes between singular and plural", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("1 Prise - 2 Prisen Salz", 4, 2), "2 Prisen - 4 Prisen Salz");
  assert.equal(s("1 Dose - 2 Dosen Tomaten", 4, 2), "2 Dosen - 4 Dosen Tomaten");
  assert.equal(s("1 Prise - 2 Prisen Salz", 3, 2), "1½ Prisen - 3 Prisen Salz");
  assert.equal(s("1 cup - 2 cups flour", 4, 2, "en"), "2 cups - 4 cups flour");
  assert.equal(s("1 Prise - 2 Prisen Salz", 1, 2), "½ Prise - 1 Prise Salz");
});

test("reads a whole number glued to a superscript fraction as a mixed amount", () => {
  assert.equal(Studio.scaleIngredient("1¹/₂ Tassen Mehl", 4, 2), "3 Tassen Mehl");
  assert.equal(Studio.scaleIngredient("1 ¹/₂ Tassen Mehl", 4, 2), "3 Tassen Mehl");
  assert.equal(Studio.scaleIngredient("1¹/₂-2 Tassen Mehl", 4, 2), "3-4 Tassen Mehl");
});

test("keeps fraction glyphs after the leading amount untouched", () => {
  assert.equal(Studio.scaleIngredient("Salz, ¹/₂ TL", 4, 2), "Salz, ¹/₂ TL");
  assert.equal(
    Studio.scaleIngredient("200 g Mehl, davon ¹/₂ zum Bestäuben", 4, 2),
    "400 g Mehl, davon ¹/₂ zum Bestäuben",
  );
});

test("scales a range whose unit carries an umlaut", () => {
  assert.equal(
    Studio.scaleIngredient("1 Stück - 2 Stück Ingwer", 4, 2),
    "2 Stück - 4 Stück Ingwer",
  );
});

test("scales a superscript fraction in the upper bound of a range", () => {
  assert.equal(Studio.scaleIngredient("1 ¹/₂-2 ¹/₂ EL", 4, 2), "3-5 EL");
  assert.equal(Studio.scaleIngredient("1¹/₂-2¹/₂ EL", 4, 2), "3-5 EL");
  assert.equal(Studio.scaleIngredient("1 ¹/₂ bis 2 ¹/₂ EL", 4, 2), "3 bis 5 EL");
  assert.equal(Studio.scaleIngredient("1-1 ¹/₂ TL", 4, 2), "2-3 TL");
  assert.equal(Studio.scaleIngredient("¹/₂ - ³/₄ TL", 4, 2), "1 - 1½ TL");
  assert.equal(Studio.scaleIngredient("1 Tasse - 1 ¹/₂ Tassen", 4, 2), "2 Tassen - 3 Tassen");
  assert.equal(Studio.scaleIngredient("1 ¹/₂-2 ¹/₂ EL", 1, 2), "¾-1¼ EL");
});

test("recipe check reads an unspaced range with units on both bounds as a quantity", () => {
  for (const row of ["200g-250g Butter", "200 g-250 g Butter", "200 g - 250 g Butter"]) {
    const parsed = Studio.parseIngredient(row);
    assert.equal(parsed.quantity, 250, row);
    assert.equal(parsed.unit, "g", row);
    assert.equal(parsed.label, "Butter", row);
  }
  // Every spelling of the same range counts the same amount, the upper bound.
  assert.equal(Studio.parseIngredient("200-250 g Butter").quantity, 250);
  // Each bound keeps its own unit: "750 g - 1 kg" is up to a kilogram, not "1 g".
  for (const [row, quantity, unit] of [
    ["750 g - 1 kg Kartoffeln", 1000, "g"],
    ["800g-1kg Hackfleisch", 1000, "g"],
    ["500 ml - 1 l Brühe", 1000, "ml"],
    ["1 kg - 500 g Kartoffeln", 500, "g"],
  ]) {
    const parsed = Studio.parseIngredient(row);
    assert.equal(parsed.quantity, quantity, row);
    assert.equal(parsed.unit, unit, row);
  }
  const r = recipe("range", ["200g-250g Butter"]);
  assert.ok(!Studio.audit(r).problems.some((p) => p.key === "studioAuditAmountUnclear"));
});

test("scaling inflects Kartoffel, Packung, Stange and Stück/Stücke", () => {
  assert.equal(Studio.scaleIngredient("1 Kartoffel", 2, 1), "2 Kartoffeln");
  assert.equal(Studio.scaleIngredient("1 Packung Nudeln", 2, 1), "2 Packungen Nudeln");
  assert.equal(Studio.scaleIngredient("1 Stange Sellerie", 2, 1), "2 Stangen Sellerie");
  assert.equal(Studio.scaleIngredient("2 Stücke Ingwer", 1, 2), "1 Stück Ingwer");
  assert.equal(Studio.scaleIngredient("1 Stück Ingwer", 3, 1), "3 Stück Ingwer");
  assert.equal(Studio.scaleIngredient("2 Stück Ingwer", 3, 2), "3 Stück Ingwer");
  assert.equal(Studio.scaleIngredient("1 package pasta", 2, 1, "en"), "2 packages pasta");
  assert.equal(Studio.scaleIngredient("1 stalk celery", 2, 1, "en"), "2 stalks celery");
});

test("a German unit word inflects and ranges scale under locale en", () => {
  assert.equal(
    Studio.scaleIngredient("1 Prise - 2 Prisen Salz", 1, 2, "en"),
    "½ Prise - 1 Prise Salz",
  );
  assert.equal(Studio.scaleIngredient("1 Dose Tomaten", 3, 1, "en"), "3 Dosen Tomaten");
  assert.equal(Studio.scaleIngredient("1 cup flour", 2, 1, "en"), "2 cups flour");
});

test("scaling agrees German produce words with the shared food forms", () => {
  assert.equal(Studio.scaleIngredient("1 Banane", 4, 2), "2 Bananen");
  assert.equal(Studio.scaleIngredient("2 Bananen", 1, 4), "½ Banane");
  assert.equal(Studio.scaleIngredient("1 Gurke", 6, 2), "3 Gurken");
  assert.equal(Studio.scaleIngredient("4 Gurken", 1, 4), "1 Gurke");
  assert.equal(Studio.scaleIngredient("1 Apfel", 4, 2), "2 Äpfel");
  assert.equal(Studio.scaleIngredient("2 Äpfel", 1, 4), "½ Apfel");
  assert.equal(Studio.scaleIngredient("1 Tomate", 4, 2), "2 Tomaten");
  assert.equal(Studio.scaleIngredient("4 Tomaten", 1, 4), "1 Tomate");
});

test("scaling a range with different units scales each bound with its own unit", () => {
  assert.equal(Studio.scaleIngredient("750 g - 1 kg Mehl", 4, 2), "1.500 g - 2 kg Mehl");
  assert.equal(Studio.scaleIngredient("750 g - 1 kg Mehl", 1, 2), "380 g - 0,5 kg Mehl");
  assert.equal(Studio.scaleIngredient("200g-250g Mehl", 4, 2), "400g-500g Mehl");
  assert.equal(Studio.scaleIngredient("200 g - 250 g Mehl", 4, 2), "400 g - 500 g Mehl");
});

test("an English or lowercase 'orange' does not pick up the German produce plural", () => {
  assert.equal(Studio.scaleIngredient("1 orange, juiced", 2, 1, "en"), "2 oranges, juiced");
  assert.equal(
    Studio.scaleIngredient("1 orange Paprikaschote", 2, 1, "de"),
    "2 orange Paprikaschoten",
  );
  assert.equal(Studio.scaleIngredient("1 Orange", 2, 1, "de"), "2 Orangen");
});

test("a parenthesized alternative scales like an inline one, a pack size stays fixed", () => {
  const s = (row, to, from, loc = "de") => Studio.scaleIngredient(row, to, from, loc);
  assert.equal(s("250 g Zucker (oder 200 g Honig)", 8, 2), "1.000 g Zucker (oder 800 g Honig)");
  assert.equal(s("250 g sugar (or 200 g honey)", 8, 2, "en"), "1,000 g sugar (or 800 g honey)");
  assert.equal(s("1 Dose (400 g) Tomaten", 2, 1), "2 Dosen (400 g) Tomaten");
  assert.equal(
    s("400 g Rinderhack (oder Sojagranulat)", 2, 1),
    "800 g Rinderhack (oder Sojagranulat)",
  );
});
