/**
 * Original illustrative flat-lay garment measurement diagrams for CNFANS UK
 * sizing guides. Every diagram reflects operator-confirmed flat-lay measuring
 * conventions (flat widths, never body circumference) and pairs high-contrast
 * numbered callout badges with a readable HTML legend so labels stay legible
 * at 375px mobile widths.
 */
export type MeasurementDiagramKind = "hoodie" | "puffer" | "jeans";

export function MeasurementDiagram({ kind }: { kind: MeasurementDiagramKind }) {
  if (kind === "puffer") return <PufferFlatLayDiagram />;
  if (kind === "jeans") return <JeansFlatLayDiagram />;
  return <HoodieFlatLayDiagram />;
}

function CalloutBadge({ cx, cy, n, accent = false }: { cx: number; cy: number; n: string; accent?: boolean }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r="14" fill={accent ? "#8a7965" : "#1b1a16"} />
      <text
        x={cx}
        y={cy + 5}
        fill="#ffffff"
        fontSize="14"
        fontWeight="700"
        textAnchor="middle"
      >
        {n}
      </text>
    </g>
  );
}

function HoodieFlatLayDiagram() {
  return (
    <figure className="editorial-diagram">
      <div className="editorial-diagram-canvas">
        <svg
          viewBox="0 0 460 330"
          role="img"
          aria-label="Illustrative flat-lay hoodie diagram showing shoulder width, flat chest width armpit to armpit, back length and sleeve length"
        >
          {/* Garment silhouette */}
          <path
            d="M160 66 C160 34 194 20 230 20 C266 20 300 34 300 66 L340 80 L410 212 L370 230 L322 144 L322 302 L138 302 L138 144 L90 230 L50 212 L120 80 Z"
            fill="#faf9f6"
            stroke="#1b1a16"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {/* Hood inner curve, hem ribbing & pocket */}
          <path d="M186 66 C200 42 260 42 274 66" fill="none" stroke="#928e85" strokeWidth="1.3" />
          <line x1="138" y1="284" x2="322" y2="284" stroke="#c9bba8" strokeWidth="1.3" />
          <path d="M178 224 L282 224 L292 272 L168 272 Z" fill="none" stroke="#d5cfc3" strokeWidth="1.2" />

          {/* 1. Shoulder Width (seam to seam) */}
          <line x1="120" y1="60" x2="340" y2="60" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <line x1="120" y1="52" x2="120" y2="80" stroke="#8a7965" strokeWidth="1.5" />
          <line x1="340" y1="52" x2="340" y2="80" stroke="#8a7965" strokeWidth="1.5" />
          <CalloutBadge cx={372} cy={60} n="1" accent />

          {/* 2. Flat Chest Width (armpit to armpit) */}
          <line x1="138" y1="150" x2="322" y2="150" stroke="#1b1a16" strokeWidth="2.2" />
          <circle cx="138" cy="150" r="3.6" fill="#1b1a16" />
          <circle cx="322" cy="150" r="3.6" fill="#1b1a16" />
          <CalloutBadge cx={230} cy={150} n="2" />

          {/* 3. Back Length (beside collar to bottom hem) */}
          <line x1="268" y1="66" x2="268" y2="302" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <circle cx="268" cy="66" r="3.4" fill="#8a7965" />
          <circle cx="268" cy="302" r="3.4" fill="#8a7965" />
          <CalloutBadge cx={268} cy={246} n="3" accent />

          {/* 4. Sleeve Length (shoulder seam to cuff) */}
          <line x1="348" y1="84" x2="416" y2="208" stroke="#1b1a16" strokeWidth="2" />
          <circle cx="348" cy="84" r="3.4" fill="#1b1a16" />
          <circle cx="416" cy="208" r="3.4" fill="#1b1a16" />
          <CalloutBadge cx={418} cy={140} n="4" />
        </svg>
      </div>
      <ol className="editorial-diagram-legend" aria-label="Hoodie measurement points">
        <li>
          <strong>1. Shoulder width</strong> — seam to seam laid flat (note dropped shoulders measure wider).
        </li>
        <li>
          <strong>2. Flat chest width</strong> — armpit to armpit laid flat (not body circumference).
        </li>
        <li>
          <strong>3. Back length</strong> — beside collar seam straight down to bottom hem.
        </li>
        <li>
          <strong>4. Sleeve length</strong> — outer shoulder seam along the sleeve edge to cuff.
        </li>
      </ol>
      <figcaption>
        Illustrative flat-lay measurement diagram for hoodies. Measure a hoodie you already wear laid flat without
        stretching — individual garment cuts and sizing vary by listing.
      </figcaption>
    </figure>
  );
}

function PufferFlatLayDiagram() {
  return (
    <figure className="editorial-diagram">
      <div className="editorial-diagram-canvas">
        <svg
          viewBox="0 0 460 330"
          role="img"
          aria-label="Illustrative flat-lay puffer jacket diagram highlighting baffle loft versus internal chest ease, shoulder width, back length and sleeve length"
        >
          {/* Puffer silhouette */}
          <path
            d="M178 40 L282 40 L292 68 L342 82 L408 220 L366 236 L322 148 L322 300 L138 300 L138 148 L94 236 L52 220 L118 82 L168 68 Z"
            fill="#faf9f6"
            stroke="#1b1a16"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {/* Centre zip & quilted baffles */}
          <line x1="230" y1="40" x2="230" y2="300" stroke="#1b1a16" strokeWidth="1.5" />
          <line x1="138" y1="118" x2="322" y2="118" stroke="#d5cfc3" strokeWidth="1.2" />
          <line x1="138" y1="164" x2="322" y2="164" stroke="#d5cfc3" strokeWidth="1.2" />
          <line x1="138" y1="210" x2="322" y2="210" stroke="#d5cfc3" strokeWidth="1.2" />
          <line x1="138" y1="256" x2="322" y2="256" stroke="#d5cfc3" strokeWidth="1.2" />

          {/* 1. Shoulder width */}
          <line x1="118" y1="62" x2="342" y2="62" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <CalloutBadge cx={374} cy={62} n="1" accent />

          {/* 2. Flat outer shell vs internal chest ease */}
          <line x1="138" y1="146" x2="322" y2="146" stroke="#1b1a16" strokeWidth="2.2" />
          <line x1="154" y1="158" x2="306" y2="158" stroke="#8a7965" strokeWidth="1.8" strokeDasharray="5 4" />
          <circle cx="138" cy="146" r="3.4" fill="#1b1a16" />
          <circle cx="322" cy="146" r="3.4" fill="#1b1a16" />
          <CalloutBadge cx={230} cy={146} n="2" />

          {/* 3. Back length */}
          <line x1="274" y1="68" x2="274" y2="300" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <CalloutBadge cx={274} cy={246} n="3" accent />

          {/* 4. Sleeve length */}
          <line x1="350" y1="86" x2="414" y2="216" stroke="#1b1a16" strokeWidth="2" />
          <CalloutBadge cx={418} cy={146} n="4" />
        </svg>
      </div>
      <ol className="editorial-diagram-legend" aria-label="Puffer jacket measurement points">
        <li>
          <strong>1. Shoulder width</strong> — seam to seam; key when layering over knitwear or a hoodie.
        </li>
        <li>
          <strong>2. Flat chest width vs. internal ease</strong> — flat armpit-to-armpit (not circumference); padded
          baffles take up internal room.
        </li>
        <li>
          <strong>3. Back length</strong> — collar base straight down to bottom hem.
        </li>
        <li>
          <strong>4. Sleeve length</strong> — outer shoulder seam to cuff end.
        </li>
      </ol>
      <figcaption>
        Illustrative flat-lay puffer measurement diagram. Insulated baffles add exterior width while reducing internal
        ease — always factor in the mid-layer worn underneath.
      </figcaption>
    </figure>
  );
}

function JeansFlatLayDiagram() {
  return (
    <figure className="editorial-diagram">
      <div className="editorial-diagram-canvas">
        <svg
          viewBox="0 0 460 340"
          role="img"
          aria-label="Illustrative flat-lay jeans diagram showing flat waist width, front rise, thigh width, inseam and hem opening"
        >
          {/* Jeans silhouette */}
          <path
            d="M146 38 L314 38 L326 140 L312 316 L244 316 L230 144 L216 316 L148 316 L134 140 Z"
            fill="#faf9f6"
            stroke="#1b1a16"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {/* Waistband & fly */}
          <line x1="144" y1="58" x2="316" y2="58" stroke="#c9bba8" strokeWidth="1.4" />
          <line x1="230" y1="58" x2="230" y2="124" stroke="#928e85" strokeWidth="1.3" />

          {/* 1. Flat Waist Width */}
          <line x1="146" y1="24" x2="314" y2="24" stroke="#1b1a16" strokeWidth="2.2" />
          <circle cx="146" cy="24" r="3.4" fill="#1b1a16" />
          <circle cx="314" cy="24" r="3.4" fill="#1b1a16" />
          <CalloutBadge cx={346} cy={24} n="1" />

          {/* 2. Front Rise */}
          <line x1="242" y1="38" x2="242" y2="144" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <CalloutBadge cx={274} cy={92} n="2" accent />

          {/* 3. Flat Thigh Width */}
          <line x1="136" y1="162" x2="228" y2="162" stroke="#1b1a16" strokeWidth="2" />
          <CalloutBadge cx={104} cy={162} n="3" />

          {/* 4. Inside Leg (Inseam) */}
          <line x1="222" y1="150" x2="208" y2="316" stroke="#8a7965" strokeWidth="2" strokeDasharray="5 4" />
          <CalloutBadge cx={182} cy={238} n="4" accent />

          {/* 5. Hem Opening */}
          <line x1="244" y1="328" x2="312" y2="328" stroke="#1b1a16" strokeWidth="2" />
          <CalloutBadge cx={346} cy={318} n="5" />
        </svg>
      </div>
      <ol className="editorial-diagram-legend" aria-label="Jeans measurement points">
        <li>
          <strong>1. Flat waist width</strong> — straight across the fastened waistband laid flat (not waist
          circumference).
        </li>
        <li>
          <strong>2. Front rise</strong> — top of the front waistband down to the crotch seam.
        </li>
        <li>
          <strong>3. Flat thigh width</strong> — across one leg just below the crotch seam.
        </li>
        <li>
          <strong>4. Inside leg (inseam)</strong> — crotch seam straight down the inner leg to the hem.
        </li>
        <li>
          <strong>5. Hem opening</strong> — flat width across the bottom ankle opening.
        </li>
      </ol>
      <figcaption>
        Illustrative flat-lay denim measurement diagram. Fasten the jeans flat without pulling the waistband — compare
        flat waist, rise, thigh width and hem opening with a pair you already wear.
      </figcaption>
    </figure>
  );
}
