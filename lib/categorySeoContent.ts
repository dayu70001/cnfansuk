import { BUSINESS_POLICY } from "./businessPolicy";

export type CategoryGuideLink = {
  href: string;
  label: string;
};

export type CategoryBuyingTip = {
  title: string;
  text: string;
};

export type CategorySeoBlock = {
  heroIntro: string;
  guideHeading: string;
  guideSummary: string;
  tips: CategoryBuyingTip[];
  links: CategoryGuideLink[];
};

const L1_CONTENT: Record<string, CategorySeoBlock> = {
  "new-in": {
    heroIntro: "Weekly clothing arrivals across outerwear, tops, bottoms and coordinated sets.",
    guideHeading: "Shopping new arrivals with confidence",
    guideSummary:
      `New styles are added each week. Compare flat measurements with a garment you already wear; ${BUSINESS_POLICY.preDispatchReviewStatement}`,
    tips: [
      {
        title: "Compare flat measurements",
        text: "Cuts vary across jackets, hoodies and trousers — check chest, shoulder or waist numbers against a favourite piece at home.",
      },
      {
        title: "Ask before ordering",
        text: "Between sizes? Share your height, weight and preferred fit with our team before submitting your order.",
      },
      {
        title: "Order preparation",
        text: `Normal preparation takes ${BUSINESS_POLICY.preparationEstimate}. ${BUSINESS_POLICY.preDispatchReviewStatement}`,
      },
    ],
    links: [
      { href: "/cnfans-size-guide", label: "Size & Measurement Guide" },
      { href: "/size-recommender", label: "Size Recommender" },
      { href: "/cnfans-qc-photos", label: "Pre-Dispatch Photo Guide" },
      { href: "/delivery", label: "UK, Europe & US Delivery" },
    ],
  },
  outerwear: {
    heroIntro:
      "Jackets, puffer jackets, gilets, bombers, windbreakers and overshirts built for UK layering across every season.",
    guideHeading: "Choosing outerwear that layers properly",
    guideSummary:
      "Outerwear fit depends on shoulder seams, sleeve length and what you wear underneath — a shell worn over a tee needs less chest room than a winter puffer layered over a heavyweight hoodie.",
    tips: [
      {
        title: "Check shoulders first",
        text: "A clean shoulder line keeps structured jackets and coats balanced; dropped shoulders add visual width without needing an extra size.",
      },
      {
        title: "Plan your mid-layer",
        text: "Measure a jacket you can zip comfortably over your thickest regular hoodie or knit, paying close attention to armhole room.",
      },
      {
        title: "Inspect closures & structure",
        text: "Check zip alignment, collar structure and cuff finish on listing photos — and on any pre-dispatch photos shared for your order.",
      },
    ],
    links: [
      { href: "/cnfans-jacket-sizing", label: "Jacket Sizing Guide" },
      { href: "/cnfans-puffer-jacket-sizing", label: "Puffer Jacket Sizing" },
      { href: "/cnfans-jacket-qc", label: "Jacket Quality Check" },
      { href: "/cnfans-winter-jacket-finds", label: "Winter Jackets Guide" },
    ],
  },
  tops: {
    heroIntro:
      "Everyday T-shirts, hoodies, sweatshirts, jumpers, polo shirts, shirts and cardigans for year-round rotation.",
    guideHeading: "Getting top & knitwear proportions right",
    guideSummary:
      "Two tops carrying the same size label can fit very differently depending on fabric weight, shoulder construction and body length.",
    tips: [
      {
        title: "Watch shoulder drop & length",
        text: "Boxy tees and relaxed hoodies often sit shorter with wider chests — compare back length as well as pit-to-pit width.",
      },
      {
        title: "Check fabric details per listing",
        text: "Lighter cotton layers sit easily beneath coats while heavier fabrics hold more structure — always check each product page for item specifics.",
      },
      {
        title: "Care protects the collar & fit",
        text: "Cool washing and avoiding high tumble-dryer heat helps cotton jersey and ribbed cuffs keep their original proportions.",
      },
    ],
    links: [
      { href: "/cnfans-hoodie-sizing", label: "Hoodie Sizing Guide" },
      { href: "/cnfans-hoodie-fabric-weight", label: "Hoodie Fabric & Weight" },
      { href: "/cnfans-size-up-or-true-to-size", label: "Size Up or True to Size?" },
      { href: "/cnfans-hoodie-qc", label: "Hoodie Pre-Dispatch Checks" },
    ],
  },
  bottoms: {
    heroIntro:
      "Straight and relaxed jeans, casual trousers, cargo trousers, joggers and shorts cut for comfortable everyday wear.",
    guideHeading: "Measuring bottoms beyond the waist number",
    guideSummary:
      "A pair of jeans or trousers feels right when the waist, front rise, thigh width and inside leg all match how you actually wear them.",
    tips: [
      {
        title: "Check front rise & thigh",
        text: "Sizing up solely for thigh room can leave a loose waistband; compare flat waist, rise and thigh width against a pair you wear often.",
      },
      {
        title: "Match hem opening to footwear",
        text: "Straight and wide legs need enough length to drape cleanly without dragging, while tapered cuts sit tidier above low trainers.",
      },
      {
        title: "Compare waistband & cloth feel",
        text: "Fixed waistbands require closer measurement checks than elasticated styles; always check the individual product page for design and material details.",
      },
    ],
    links: [
      { href: "/cnfans-jeans-sizing", label: "Jeans Sizing Guide" },
      { href: "/cnfans-trouser-finds", label: "Casual Trousers Guide" },
      { href: "/cnfans-cargo-pants-finds", label: "Cargo Trousers Guide" },
      { href: "/cnfans-size-guide", label: "Full Measurement Guide" },
    ],
  },
  "co-ords-sets": {
    heroIntro:
      "Coordinated tracksuits and casual co-ords designed to wear together as a complete outfit or split as daily separates.",
    guideHeading: "Sizing matching sets without compromises",
    guideSummary:
      "A two-piece set combines two fit decisions in one purchase. Always review both the top and bottom proportions before choosing your size.",
    tips: [
      {
        title: "Prioritise your harder-to-fit half",
        text: "Drawcord waistbands offer slight flexibility on joggers, whereas shoulder width and sleeve length on tops are fixed.",
      },
      {
        title: "Check top-to-bottom balance",
        text: "A relaxed zip top or sweatshirt balances cleanly with straight or gently tapered bottoms rather than excess ankle stacking.",
      },
      {
        title: "Wash matching pieces together",
        text: "Washing top and bottoms on the same cool cycle helps colour and fabric texture age evenly over time.",
      },
    ],
    links: [
      { href: "/cnfans-tracksuit-sizing", label: "Tracksuit Sizing Guide" },
      { href: "/cnfans-tracksuit-finds", label: "Tracksuit Finds Guide" },
      { href: "/cnfans-co-ord-finds", label: "Co-ords & Sets Guide" },
      { href: "/size-recommender", label: "Size Recommender" },
    ],
  },
};

const L2_CONTENT: Record<string, Partial<CategorySeoBlock>> = {
  "outerwear/jackets": {
    guideHeading: "Checking jacket fit, shoulders and sleeves",
    guideSummary:
      "Compare shoulder seam width, chest width and sleeve length against a jacket you already zip comfortably over your normal base layer.",
    links: [
      { href: "/cnfans-jacket-sizing", label: "Jacket Sizing Guide" },
      { href: "/cnfans-jacket-qc", label: "Jacket Quality Checks" },
      { href: "/cnfans-jacket-finds", label: "Jacket Finds Guide" },
    ],
  },
  "outerwear/puffers": {
    guideHeading: "Puffer jacket sizing and pre-dispatch checks",
    guideSummary:
      "Insulated baffles add external volume without always adding internal room. Check shoulder width, armhole ease and baffle symmetry before dispatch.",
    tips: [
      {
        title: "Separate loft from oversized fit",
        text: "A filled jacket looks wider from the outside; judge fit by internal chest ease over the hoodie or knit you plan to wear.",
      },
      {
        title: "Check hip coverage & hem",
        text: "Quilted chambers can draw the hem slightly shorter when filled — compare back length against another padded coat.",
      },
      {
        title: "Inspect zip & baffle details",
        text: "Check baffle layout, pocket zips, collar height and hood closure in listing photos and any pre-dispatch photos shared for your order.",
      },
    ],
    links: [
      { href: "/cnfans-puffer-jacket-sizing", label: "Puffer Jacket Sizing" },
      { href: "/cnfans-puffer-qc", label: "Puffer Quality Check" },
      { href: "/cnfans-down-jacket-finds", label: "Down Jacket Guide" },
    ],
  },
  "outerwear/gilets": {
    guideHeading: "Layering gilets over hoodies and knitwear",
    guideSummary:
      "Without sleeves to restrict arm movement, chest ease and armhole depth are the two measurements that decide whether a gilet layers smoothly over fleece or knitwear.",
    links: [
      { href: "/cnfans-jacket-sizing", label: "Outerwear Sizing Guide" },
      { href: "/cnfans-winter-jacket-finds", label: "Winter Layering Guide" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "outerwear/bomber-jackets": {
    guideHeading: "Bomber jacket proportions and ribbed hems",
    guideSummary:
      "Bombers naturally sit closer to the hip with elasticated ribbing at the waist and cuffs. Check both chest width and bottom hem width so the jacket closes cleanly.",
    links: [
      { href: "/cnfans-jacket-sizing", label: "Jacket Sizing Guide" },
      { href: "/cnfans-jacket-qc", label: "Jacket Quality Checks" },
      { href: "/cnfans-size-up-or-true-to-size", label: "Size Up or True to Size?" },
    ],
  },
  "outerwear/windbreakers": {
    guideHeading: "Choosing lightweight windbreakers for UK weather",
    guideSummary:
      "Unlined shells pack easily and work across changeable conditions. Allow enough shoulder and sleeve ease if you plan to wear a sweatshirt underneath.",
    links: [
      { href: "/cnfans-windbreaker-finds", label: "Windbreaker Buying Guide" },
      { href: "/cnfans-jacket-sizing", label: "Jacket Sizing Guide" },
      { href: "/cnfans-jacket-qc", label: "Outerwear Quality Checks" },
    ],
  },
  "outerwear/overshirts": {
    guideHeading: "Styling overshirts between shirt and jacket",
    guideSummary:
      "An overshirt works best worn open over a tee or buttoned over a light knit. Compare chest ease and sleeve length with a casual jacket rather than a fitted dress shirt.",
    links: [
      { href: "/cnfans-shirt-finds", label: "Shirts & Overshirts Guide" },
      { href: "/cnfans-jacket-sizing", label: "Outerwear Sizing Guide" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "tops/t-shirts": {
    guideHeading: "Comparing T-shirt weight, neckline and cut",
    guideSummary:
      "Check chest width, shoulder drop and back length to separate classic regular tees from boxy, relaxed everyday silhouettes.",
    links: [
      { href: "/cnfans-t-shirt-finds", label: "T-Shirts Guide" },
      { href: "/cnfans-graphic-t-shirt-finds", label: "Graphic Tees Guide" },
      { href: "/cnfans-size-up-or-true-to-size", label: "Size Up or True to Size?" },
    ],
  },
  "tops/polo-shirts": {
    guideHeading: "Checking polo collar structure and sleeve length",
    guideSummary:
      "A neat polo relies on shoulder seam placement, collar placket lie and a sleeve cuff that finishes cleanly mid-bicep without flaring.",
    links: [
      { href: "/cnfans-polo-shirt-finds", label: "Polo Shirt Guide" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
      { href: "/size-recommender", label: "Size Recommender" },
    ],
  },
  "tops/shirts": {
    guideHeading: "Shirt collar, shoulder and hem checks",
    guideSummary:
      "Decide whether you will wear the shirt tucked, untucked or open as a light layer — back length and chest ease change the look completely.",
    links: [
      { href: "/cnfans-shirt-finds", label: "Shirts Buying Guide" },
      { href: "/cnfans-long-sleeve-finds", label: "Long-Sleeve Guide" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "tops/hoodies": {
    guideHeading: "Hoodie sizing, proportions and quality checks",
    guideSummary:
      "General buying tip: hoodie comfort comes down to chest width, shoulder construction, sleeve reach and overall fabric feel — check each live product listing for item specifics.",
    tips: [
      {
        title: "Measure a hoodie you wear often",
        text: "Laid-flat pit-to-pit width and back length tell you far more than an S–XXL neck tag alone.",
      },
      {
        title: "Check zip vs pullover ease",
        text: "Zip-through hoodies can feel less forgiving across a snug chest than pullovers — leave comfortable layering ease.",
      },
      {
        title: "Review cuff & graphic details",
        text: "Check ribbing finish, print or embroidery placement and hood shape on listing photos and any pre-dispatch photos shared for your order.",
      },
    ],
    links: [
      { href: "/cnfans-hoodie-sizing", label: "Hoodie Sizing Guide" },
      { href: "/cnfans-hoodie-fabric-weight", label: "Hoodie Fabric & Weight" },
      { href: "/cnfans-hoodie-qc", label: "Hoodie Quality Checks" },
    ],
  },
  "tops/sweatshirts": {
    guideHeading: "Crewneck sweatshirt fit and layering advice",
    guideSummary:
      "Without a hood adding bulk at the collar, crewnecks layer cleanly beneath jackets and coats. Check neckline opening, shoulder drop and hem ribbing.",
    links: [
      { href: "/cnfans-sweatshirt-finds", label: "Sweatshirts Guide" },
      { href: "/cnfans-hoodie-fabric-weight", label: "Loopback vs Brushed Fleece" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "tops/jumpers": {
    guideHeading: "Choosing knitted jumpers for UK layering",
    guideSummary:
      "Knitwear stretches slightly differently from woven jersey. Check shoulder seam, sleeve length and knit density against a jumper you already wear comfortably.",
    links: [
      { href: "/cnfans-sweater-finds", label: "Sweater & Jumper Guide" },
      { href: "/cnfans-knitwear-finds", label: "Knitwear Overview" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "tops/cardigans": {
    guideHeading: "Cardigan placket, drape and layering fit",
    guideSummary:
      "Because cardigans can be worn open over a tee or buttoned over a shirt, check both closed chest width and shoulder structure so the front placket sits flat.",
    links: [
      { href: "/cnfans-cardigan-finds", label: "Cardigan Buying Guide" },
      { href: "/cnfans-knitwear-finds", label: "Knitwear Overview" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "bottoms/jeans": {
    guideHeading: "Denim rise, leg cut and hem length checks",
    guideSummary:
      "Compare flat waist, front rise, thigh width and inside leg with your favourite pair of jeans to pick between straight, relaxed, baggy and tapered cuts.",
    links: [
      { href: "/cnfans-jeans-sizing", label: "Jeans Sizing Guide" },
      { href: "/cnfans-baggy-jeans-finds", label: "Baggy Jeans Guide" },
      { href: "/cnfans-slim-straight-jeans-finds", label: "Slim & Straight Denim" },
    ],
  },
  "bottoms/trousers": {
    guideHeading: "Everyday trouser rise, drape and shoe break",
    guideSummary:
      "Check waistband construction (fixed vs elasticated), front rise and inside leg so the hem meets your everyday footwear cleanly.",
    links: [
      { href: "/cnfans-trouser-finds", label: "Trousers Buying Guide" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
      { href: "/size-recommender", label: "Size Recommender" },
    ],
  },
  "bottoms/cargo-trousers": {
    guideHeading: "Balancing cargo pockets and leg volume",
    guideSummary:
      "Utility pockets add width at the thigh. Compare hip, thigh and ankle opening measurements so the silhouette stays balanced rather than overly heavy.",
    links: [
      { href: "/cnfans-cargo-pants-finds", label: "Cargo Trousers Guide" },
      { href: "/cnfans-trouser-finds", label: "Trouser Fit Notes" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
  "bottoms/joggers": {
    guideHeading: "Jogger waistbands, rise and cuffed vs open hems",
    guideSummary:
      "An elastic waist adjusts easily, but rise and inside leg still determine comfort when sitting and walking. Cuffed hems hold slight extra length tidier than open hems.",
    links: [
      { href: "/cnfans-tracksuit-sizing", label: "Tracksuit & Jogger Sizing" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
      { href: "/category/co-ords-sets/tracksuits", label: "Browse Tracksuits" },
    ],
  },
  "bottoms/shorts": {
    guideHeading: "Choosing shorts by outseam length and leg opening",
    guideSummary:
      "Compare flat waist, front rise and total outseam against a pair of shorts you already like to judge whether the hem lands above or near the knee.",
    links: [
      { href: "/cnfans-shorts-finds", label: "Shorts Buying Guide" },
      { href: "/cnfans-denim-shorts-finds", label: "Denim Shorts Guide" },
      { href: "/cnfans-summer-outfits", label: "UK Summer Outfits" },
    ],
  },
  "co-ords-sets/tracksuits": {
    guideHeading: "Checking tracksuit top and jogger proportions together",
    guideSummary:
      "Match top chest/sleeve ease with jogger waist, rise and inside leg so both halves feel balanced worn together or split with other wardrobe basics.",
    links: [
      { href: "/cnfans-tracksuit-sizing", label: "Tracksuit Sizing Guide" },
      { href: "/cnfans-tracksuit-finds", label: "Tracksuit Finds Guide" },
      { href: "/cnfans-hoodie-fabric-weight", label: "Fleece vs Loopback Guide" },
    ],
  },
  "co-ords-sets/casual-co-ords": {
    guideHeading: "Styling casual co-ords together and as separates",
    guideSummary:
      "Review both top and bottom measurements before ordering — a versatile set pairs effortlessly with plain tees, denim or outerwear on separate days.",
    links: [
      { href: "/cnfans-co-ord-finds", label: "Co-ords & Sets Guide" },
      { href: "/cnfans-tracksuit-sizing", label: "Two-Piece Set Sizing" },
      { href: "/cnfans-size-guide", label: "Measurement Guide" },
    ],
  },
};

export function getCategorySeoBlock(categorySlug: string, subcategorySlug?: string): CategorySeoBlock {
  const parent = L1_CONTENT[categorySlug] || L1_CONTENT["new-in"];
  if (!subcategorySlug) return parent;
  const sub = L2_CONTENT[`${categorySlug}/${subcategorySlug}`];
  if (!sub) return parent;
  return {
    heroIntro: sub.heroIntro || parent.heroIntro,
    guideHeading: sub.guideHeading || parent.guideHeading,
    guideSummary: sub.guideSummary || parent.guideSummary,
    tips: sub.tips || parent.tips,
    links: sub.links || parent.links,
  };
}

export function getProductGuideLink(category: string, subcategory?: string): CategoryGuideLink {
  if (category === "outerwear" && subcategory === "puffers") {
    return { href: "/cnfans-puffer-jacket-sizing", label: "Puffer Jacket Sizing Guide" };
  }
  if (category === "outerwear") {
    return { href: "/cnfans-jacket-sizing", label: "Jacket Sizing Guide" };
  }
  if (category === "tops" && (subcategory === "hoodies" || subcategory === "sweatshirts")) {
    return { href: "/cnfans-hoodie-sizing", label: "Hoodie & Sweatshirt Sizing Guide" };
  }
  if (category === "bottoms" && subcategory === "jeans") {
    return { href: "/cnfans-jeans-sizing", label: "Jeans Sizing Guide" };
  }
  if (category === "co-ords-sets") {
    return { href: "/cnfans-tracksuit-sizing", label: "Tracksuit & Set Sizing Guide" };
  }
  return { href: "/cnfans-size-guide", label: "Clothing Size & Measurement Guide" };
}
