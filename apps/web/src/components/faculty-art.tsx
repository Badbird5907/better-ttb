import { type ReactNode, useId } from "react";

import type { Faculty } from "@/stores/term";

const SCENES: Record<Faculty, { Scene: () => ReactNode; ink: string; sky: [top: string, horizon: string] }> = {
  ARTSC: { Scene: SunnyCampus, ink: "#53352b", sky: ["#5bb9ee", "#e6f6fb"] },
  APSC: { Scene: StormyCampus, ink: "#0c1024", sky: ["#292c56", "#8985c1"] },
  ERIN: { Scene: MississaugaCampus, ink: "#2b2a35", sky: ["#4fb0ec", "#e2f5fb"] },
  SCAR: { Scene: ScarboroughCampus, ink: "#262b4d", sky: ["#2f6fd6", "#b5dcf8"] },
};

export function FacultyArt({ faculty }: { faculty: Faculty }) {
  const { Scene, ink, sky } = SCENES[faculty];
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 180"
      preserveAspectRatio="xMidYMax slice"
      className="h-full w-full transition-transform duration-300 ease-out motion-safe:group-hover:scale-[1.035]"
      color={ink}
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth="1.4"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={sky[0]} />
          <stop offset=".7" stopColor={sky[1]} />
        </linearGradient>
      </defs>
      <rect width="360" height="180" fill={`url(#${id})`} stroke="none" />
      <Scene />
    </svg>
  );
}

function SunnyCampus() {
  return (
    <>
      <g fill="#fff" stroke="none">
        <path d="M34 62q3-11 14-9 6-15 23-10 9-9 21-3 13-3 15 9 11 0 12 13Z" />
        <path d="M236 50q2-9 12-8 6-13 21-9 10-9 23-2 13-3 17 8 10 0 12 11Z" />
        <path d="M318 88q3-11 14-9 7-12 30-9v18Z" opacity=".9" />
        <path d="M-4 98V80q13-4 19 6 10 0 12 12Z" opacity=".9" />
      </g>
      <path d="M222 72q5-2 9 4 2-7 10-7m7-6q4-1 6 3 2-5 7-5" fill="none" />
      <UniversityCollege />
      {[[-3, 105], [333, 97], [307, 126], [23, 132]].map(([x, y], i) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path d="M0 48Q-12 43-6 30Q-8 18 2 17Q3 3 16 2Q30 2 32 17Q41 19 39 33Q46 52 23 53H6Z" fill={i < 2 ? "#66bb80" : "#ade075"} />
          <path d="M16 85V18m0 22L5 31m11 17 13-16" fill="none" strokeWidth="2" />
        </g>
      ))}
      <path d="M0 167h360v14H0Z" fill="#86c75f" />
      <path d="m168 167-19 14h62l-19-14Z" fill="#f4daae" stroke="none" />
    </>
  );
}

function StormyCampus() {
  const rain = useId();
  return (
    <>
      <defs>
        <pattern id={rain} width="57" height="46" patternUnits="userSpaceOnUse">
          <path d="M8 5l-5 10m33 6-7 14m23-23-3 6M17 34l-3 6" stroke="#c9daff" strokeWidth="1" />
        </pattern>
      </defs>
      <g stroke="none">
        <path fill="#383963" d="M0 0h360v40q-20 10-36-5-20 9-33-3-16 8-36-6-31 9-51-7-17 10-33 1-17 21-44 11-16 17-37 7-22 17-47 2Q24 57 0 49Z" />
        <path fill="#171b36" d="M0 0h360v21q-20 8-33-4-24 14-41-1-20 12-38-3-33 6-45-8-20 14-44 4-19 15-40 6-23 23-48 9-21 16-42 2Q16 36 0 33Z" />
        <path fill="#f2edff" d="M83 21 41 56l17-1-32 40 51-49-19 1ZM328 25l-16 24 13-2-19 34 33-41-15 3Z" />
      </g>
      <path d="m58 55 6 13-4 8m-12-27-11-6-12 5m300 0 5 10 11 6" fill="none" stroke="#dbd9ff" />
      <Myhal />
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? "translate(343 5) scale(-1 1)" : "translate(28 0)"}>
          <path d="M13 175l5-51-5-25 9 24-3 52Z" fill="currentColor" />
          <path d="M19 144 5 127 1 113m18 18 15-13 5-13m-6 14 15-4M18 157l10-14 15-5m-16 6 3-12M6 128l-8-2m20-11 6-13" fill="none" strokeWidth="2.5" />
        </g>
      ))}
      <path d="M0 173h360v7H0" fill="currentColor" />
      <rect width="360" height="180" fill={`url(#${rain})`} stroke="none" opacity=".36" />
    </>
  );
}

function UniversityCollege() {
  return (
    <g fill="#cfb99f" strokeWidth="1.2">
      {/* Slate roof and matching mansard pavilions on either side of the tower. */}
      <path d="M10 166v-42h340v42" fill="#ae947e" />
      <path d="M37 166v-56h286v56" />
      <path d="M36 111 54 94h252l18 17Z" fill="#68616a" />
      <path d="M36 112h288M36 136h288" stroke="#947558" strokeWidth="3" />
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? "translate(360 0) scale(-1 1)" : undefined}>
          <path d="M36 166v-55h41v55M38 109V84h5v12m28 0V84h5v25" />
          <path d="M34 111q10-14 13-33h19q3 19 13 33Z" fill="#78918b" />
          <path d="M42 110 50 79h13l8 31Z" fill="#a8b6a5" />
          <path d="M45 79h23m-20 0v-6m17 6v-6M54 94l3-6 3 6m-12 10 3-6 3 6m5 0 3-6 3 6" fill="none" />
          <path d="M139 167v-58l23-15v73M136 110l26-17" fill="#e4caab" />
          {[42, 53, 64, 85, 96, 111, 122, 146].map((x) => (
            <g key={x} transform={`translate(${x} 0)`}>
              <path d="M0 131v-10a4 4 0 0 1 8 0v10ZM0 161v-10a4 4 0 0 1 8 0v10Z" fill="#514044" />
              <path d="M0 128h8m-8 30h8" stroke="#fce3c4" />
            </g>
          ))}
          <path d="M145 145q5-9 10 0m-10-29q5-9 10 0M82 165v-13a12.5 12.5 0 0 1 25 0v13" fill="none" />
        </g>
      ))}

      {/* University College's single corner spire, belfry and paired Romanesque arches. */}
      <path d="M160 167V42h40v125M158 46v-8h6v3h29v-3h9v8Z" />
      <path d="M191 39 198 14l7 25Z" fill="#59515a" />
      <path d="M198 15V9m-39 41h42m-41 33h40m-40 12h40" fill="none" />
      <path d="M157 167V87h7v80m32 0V87h7v80" fill="#c8a885" />
      {[166, 176, 186].map((x) => (
        <path key={x} d={`M${x} 77V66a4 4 0 0 1 8 0v11Z`} fill="#796252" />
      ))}
      <path d="M165 80h30M165 61q5-7 10 0 5-7 10 0 5-7 10 0" fill="none" />
      <path d="M170 89h20" strokeWidth="3" strokeDasharray="2 4" />
      <path d="M166 129v-15a14 14 0 0 1 28 0v15Z" fill="#f7dbb1" />
      <path d="M169 127v-10a5 5 0 0 1 10 0v10Zm12 0v-10a5 5 0 0 1 10 0v10Z" fill="#514044" />
      <path d="M164 131h32m-34 36v-16l18-17 18 17v16" fill="#f4d4a5" />
      <path d="M166 167v-5a14 14 0 0 1 28 0v5m-24 0v-5a10 10 0 0 1 20 0v5" fill="none" />
      <path d="M174 167v-6a6 6 0 0 1 12 0v6Z" fill="#874633" />
      <path d="M180 155v12" />
    </g>
  );
}

function Myhal() {
  return (
    <g strokeWidth="1.25">
      {/* Low neighbouring rooflines frame the taller Engineering building. */}
      <path d="M0 174v-42l37-13 36 13h40v42m140 0v-46h16l19-21 23 21h49v46" fill="#343650" />
      <path d="M0 139h105m157-3h98M37 124l24 9H13Z" fill="#17192f" />
      <path d="M27 145v23m14-23v23m14-23v23m14-23v23m14-23v23m192-22v22m13-22v22m13-22v22m13-22v22m13-22v22" strokeWidth="5" />

      {/* The mechanical storey sits back from the fins on both street fronts. */}
      <path d="M110 71V51L225 12l30 55v27Z" fill="#536089" />
      <path d="M225 12v45l30 37V67Z" fill="#313859" />
      <path d="M126 46v14m17-20v15m17-21v15m17-20v14m17-20v15m17-21v15" opacity=".4" />
      <path d="M103 174v-26h155v26" fill="#20253e" />
      <path d="M110 172v-19l117-3v22Z" fill="#c98a58" />
      <path d="M116 168l31-14m29 17 39-19" stroke="#faca7b" strokeWidth="3" />
      <path d="M120 152v21m14-21v21m14-21v21m14-21v21m14-21v21m14-21v21m14-21v21m14-21v21" strokeWidth="2" />
      <path d="M233 158h19v15h-19Z" fill="#71526a" />
      <path d="M239 158v15m7-15v15" strokeWidth="2" />
      <path d="M230 153h30l6 5h-36Z" fill="#717594" />
      <MyhalFacade />
      <MyhalFacade side />
    </g>
  );
}

// Project each band between the sloping roofline and the top of the glass lobby.
function MyhalFacade({ side = false }: { side?: boolean }) {
  const width = side ? 30 : -130;
  const x = (u: number) => 230 + width * u;
  const top = (u: number) => 26 + (side ? 60 : 40) * u;
  const y = (u: number, v: number) => top(u) + (154 - top(u)) * v;
  function panel(left: number, right: number, upper = 0, lower = 1) {
    return `M${x(left)} ${y(left, upper)}L${x(right)} ${y(right, upper)}V${y(right, lower)}L${x(left)} ${y(left, lower)}Z`;
  }

  const bays = side ? 4 : 12;
  return (
    <g>
      <path d={panel(0, 1)} fill={side ? "#222c50" : "#33436b"} />
      {/* A few labs are still lit after dark. */}
      <path
        d={side
          ? panel(2 / bays, 3 / bays, .4, .6)
          : panel(1 / bays, 2 / bays, .2, .4) + panel(6 / bays, 8 / bays, .6, .8)}
        fill="#ffcf80"
      />
      {Array.from({ length: bays }, (_, i) => {
        const u = i / bays;
        const atrium = !side && i >= 4 && i < 9;
        return (
          <g key={i}>
            <path d={panel(u, u + (atrium ? .17 : .41) / bays)} fill={side ? "#646688" : "#c8b6a5"} />
            {atrium && <path d={panel(u + .5 / bays, u + .62 / bays)} fill="#99a1ba" />}
          </g>
        );
      })}
      {[0, .2, .4, .6, .8, 1].map((v) => (
        <path key={v} d={`M${x(0)} ${y(0, v)}L${x(1)} ${y(1, v)}`} stroke={side ? "#70769a" : "#a3acc1"} strokeWidth="2" />
      ))}
      <path d={panel(0, 1)} fill="none" />
    </g>
  );
}

type Edge = [x: number, top: number, bottom: number];

// A wall seen at an angle, from its near edge to its far edge. Both axes run
// from 0 to 1, and bays narrow with distance as they do in a photo.
function wall([x0, top0, bottom0]: Edge, [x1, top1, bottom1]: Edge) {
  const depth = (bottom0 - top0) / (bottom1 - top1);
  function point(u: number, v: number) {
    const t = (u * depth) / (1 + u * (depth - 1));
    const top = top0 + (top1 - top0) * t;
    const bottom = bottom0 + (bottom1 - bottom0) * t;
    return `${(x0 + (x1 - x0) * t).toFixed(1)} ${(top + (bottom - top) * v).toFixed(1)}`;
  }
  return {
    panel: (left = 0, right = 1, upper = 0, lower = 1) =>
      `M${point(left, upper)}L${point(right, upper)}L${point(right, lower)}L${point(left, lower)}Z`,
    row: (v: number, left = 0, right = 1) => `M${point(left, v)}L${point(right, v)}`,
    column: (u: number, upper = 0, lower = 1) => `M${point(u, upper)}L${point(u, lower)}`,
  };
}

const steps = (count: number) => Array.from({ length: count }, (_, i) => i);

// UTM: copper panels wrapping a long, dark-finned glass front under a deep eave.
function MississaugaCampus() {
  const glass = useId();
  const front = wall([140, 24, 158], [312, 86, 146]);
  const side = wall([140, 10, 118], [16, 62, 123]);
  const lobby = wall([140, 118, 158], [10, 123, 152]);
  const bays = 18;
  return (
    <>
      <defs>
        <clipPath id={glass}><path d={front.panel(0, 1, 0, .62)} /></clipPath>
      </defs>
      <g fill="#fff" stroke="none">
        <path d="M232 54v-9q2-13 17-12 6-19 27-15 9-14 27-8 13-9 25 2 16-4 21 10 9 1 13 8v24Z" />
        <path d="M322 82q3-10 14-9 6-11 25-9v28h-33q-7-3-6-10Z" />
        <path d="M-4 32q10-9 19-1 10-4 14 5 8 0 9 7H-4Z" opacity=".9" />
      </g>

      {/* Neighbouring buildings and the tree-lined walk beyond. */}
      <path d="M318 104h17v-5h12v52h-29Z" fill="#c3c9d4" />
      <path d="M322 110h9v34h-9m15-38h7v38h-7" fill="#63748c" />
      <path d="M338 152q-7-13 2-22-2-13 9-17 3-11 13-11v52Z" fill="#3f7d4c" />
      <path d="M0 150h360v31H0Z" fill="#eadfcb" />
      <path d="M296 150h65v11h-65Z" fill="#8ccb58" />

      {/* The upper floors overhang a dark glass lobby. */}
      <path d={lobby.panel()} fill="#1d2b3b" />
      <path d={lobby.panel(.12, .3, .12) + lobby.panel(.44, .6, .12)} fill="#37667f" />
      {[.12, .21, .3, .44, .52, .6, .75].map((u) => <path key={u} d={lobby.column(u)} />)}
      <path d={side.panel()} fill="#b9592f" />
      <path d={side.panel(0, .07)} fill="#eda63f" />
      <path d={side.panel(.36, .7, .06, .94)} fill="#4b2a27" />
      <path d={side.panel(.4, .5, .14, .86) + side.panel(.55, .65, .14, .86)} fill="#3f86ad" />
      <path d={side.panel(.7, .74)} fill="#eda63f" />
      <path d={[.3, .55, .78].map((v) => side.row(v, .07, .36) + side.row(v, .74, 1)).join("") + side.column(.21) + side.column(.87)} stroke="#8a3d22" fill="none" strokeWidth="1" />

      <path d={front.panel()} fill="#1a2b40" />
      <path d={front.panel(0, 1, 0, .62)} fill="#1f77b8" />
      {steps(bays).map((i) => (
        <path key={i} d={front.panel((i + .5) / bays, (i + 1) / bays, 0, .62)} fill={i % 3 === 1 ? "#5cc3ee" : "#2f94d3"} stroke="none" />
      ))}
      <g clipPath={`url(#${glass})`} fill="#fff" stroke="none">
        <path d="M136 66q8-12 18-6 8-14 20-4 10-3 12 8 10-1 11 8-10 7-24 4-20 9-37 0Z" opacity=".72" />
        <path d="M206 89q6-10 15-5 9-9 18 1 12-3 14 8-22 10-47-4Z" opacity=".6" />
        <path d="M150 37q9-7 16 1 11-1 13 8-18 3-29-9Z" opacity=".5" />
      </g>
      <path d={steps(9).map((i) => front.panel((2 * i + .2) / bays, (2 * i + 1.3) / bays, .79, .97)).join("")} fill="#2f5a75" stroke="none" />
      <path d={steps(bays).map((i) => front.column((i + .5) / bays)).join("")} stroke="#0f2034" strokeWidth=".8" />
      <path d={steps(bays).map((i) => front.panel(i / bays, (i + .16) / bays)).join("")} fill="#0f2034" stroke="none" />
      <path d={front.row(.27) + front.row(.62) + front.row(.77)} stroke="#0f2034" fill="none" />
      <path d={front.panel()} fill="none" />

      <path d="M140 10 324 82 312 88 140 27Z" fill="#7c3d24" />
      <path d="M312 87 324 81v55l-12 3Z" fill="#c9653a" />
      <path d="M140 7 325 78v5L140 12Z" fill="#f0b27c" />
      <path d="M140 9 14 62" strokeWidth="3" />

      {/* Slate paving with scattered pale stones, a planter and a bench. */}
      <path d="M150 161 360 157v24H92Z" fill="#5d6677" stroke="none" />
      <path
        d={steps(4).flatMap((row) => steps(13).filter((i) => (i * 5 + row * 3) % 4 < 1 || (i + row * 2) % 7 === 2).map((i) => {
          const y = 162 + row * 4.5 + row * row * .3;
          const width = 15 + row * 3;
          return `M${(150 - row * 13 + i * width).toFixed(1)} ${y.toFixed(1)}h${width - 2}l-4 3.2h${2 - width}Z`;
        })).join("")}
        fill="#cfd3da"
        stroke="none"
      />
      <Sapling x={262} y={152} scale={.62} leaf="#b5d94a" shade="#7fae34" trunk="#6d5140" />
      <path d="M220 147h82v13l-82 1Z" fill="#c8c1b4" />
      <path d="M218 145h86v4h-86Z" fill="#e6e0d3" />
      <path d="M322 162V88m0 3-20 4m20-4 17 1" fill="none" strokeWidth="2" />
      <path d="M58 163h78v11H58Z" fill="#cbc4b8" />
      <path d="M56 161h82v4H56Z" fill="#efe9dd" />
      <Sapling x={68} y={170} scale={.95} leaf="#c3e052" shade="#8dbb39" trunk="#f6f1e4" />
      <Sapling x={29} y={179} scale={1.2} leaf="#b2d644" shade="#7fae34" trunk="#f6f1e4" />
    </>
  );
}

// UTSC: the Instructional Centre's glass blade, stepped green-glazed atrium and
// grey brick wing with staggered slot windows.
function ScarboroughCampus() {
  const low = wall([41, 46, 150], [13, 50, 148]);
  const blade = wall([41, 6, 151], [87, 52, 147]);
  const stair = wall([108, 64, 148], [87, 66, 147]);
  const atrium = wall([108, 64, 148], [153, 95, 146]);
  const link = wall([190, 76, 148], [153, 96, 146]);
  const linkSide = wall([190, 76, 148], [212, 84, 147]);
  const brick = wall([245, 62, 137], [186, 94, 134]);
  const wing = wall([245, 62, 137], [362, 101, 140]);
  const upper = wall([291, 58, 100], [348, 80, 104]);
  return (
    <>
      <path d="M296 30q3-8 13-6 6-11 20-6 7-5 14 1 9 0 11 11Z" fill="#fff" stroke="none" opacity=".9" />
      <path d="M150 38q5-1 8 4 2-6 9-7m7 12q4 0 6 3 2-4 6-4" fill="none" stroke="#f3f8ff" strokeLinecap="round" />
      <path d="M0 140q14-12 28-3h304q14-10 29-2v20H0Z" fill="#5d9a4e" />
      <path d="M0 150h360v31H0Z" fill="#efe6d8" />

      {/* Stepped curtain walls, with green glass picking out the edges. */}
      <path d={low.panel()} fill="#8fb0c8" />
      <path d={low.panel(.82, 1)} fill="#35b48c" />
      <path d={[.2, .4, .6, .8].map((v) => low.row(v)).join("") + low.column(.42)} fill="none" stroke="#5b7f9e" strokeWidth="1" />
      <path d={stair.panel()} fill="#a9cbdc" />
      <path d={stair.panel(.68, 1)} fill="#35b48c" />
      <path d={atrium.panel()} fill="#83b4cd" />
      <path d={atrium.panel(0, .13) + atrium.panel(.42, .5, .2, .8) + atrium.panel(.72, .8)} fill="#35b48c" />
      <path d={atrium.panel(.13, .42, .4, .6) + atrium.panel(.5, .72, .6, .8) + stair.panel(0, .68, .2, .4)} fill="#c9ebef" stroke="none" />
      <path d={[.2, .4, .6, .8].map((v) => stair.row(v) + atrium.row(v)).join("") + atrium.column(.28) + atrium.column(.61)} fill="none" stroke="#3f6d8d" strokeWidth="1" />
      <path d={link.panel()} fill="#9fd0d8" />
      <path d={linkSide.panel()} fill="#5d8fab" />
      <path d={[.12, .36, .6].map((u) => link.panel(u, u + .1)).join("") + linkSide.panel(.4, .6)} fill="#35b48c" stroke="none" />
      <path d={[.2, .4, .6, .8].map((v) => link.row(v) + linkSide.row(v)).join("") + link.column(.29) + link.column(.53) + link.column(.77)} fill="none" stroke="#3f6d8d" strokeWidth="1" />
      <path d="M160 116 184 109v39h-24Z" fill="#c4e6ea" />
      <path d="M160 129h24m-12-16v35" fill="none" stroke="#3f6d8d" strokeWidth="1" />

      {/* The blade rises past the roof, where only frosted glass remains. */}
      <path d={blade.panel()} fill="#a5c4d8" />
      <path d={blade.panel(0, 1, 0, .34)} fill="#f2f9fb" />
      <path d={blade.panel(.84, 1, .34, .82)} fill="#35b48c" stroke="none" />
      <path d={blade.panel(.2, .4, .5, .66) + blade.panel(.6, .84, .34, .5)} fill="#d8eff3" stroke="none" />
      <path d={[.2, .4, .6, .8].map((u) => blade.column(u)).join("") + [.5, .66, .82].map((v) => blade.row(v)).join("")} fill="none" stroke="#6b90ab" strokeWidth="1" />
      <path d={blade.row(.34) + blade.panel()} fill="none" />
      <path d={blade.panel(0, 1, .84)} fill="#3a4a66" />
      <path d={blade.panel(.08, .2, .84) + blade.panel(.62, .76, .84)} fill="#e9eef2" />

      {/* Brick wing over a recessed café. */}
      <path d="M186 130h175v21H186Z" fill="#2c3352" />
      <path d="M224 138h20v7h-20Z" fill="#6fd35d" stroke="none" />
      <path d="M251 138h28v13h-28Z" fill="#f08a4b" stroke="none" />
      <path d="M284 139h77v12h-77Z" fill="#4c86a8" stroke="none" />
      <path d="M200 136v15m13-15v15m35-14v14m31-14v14m17-13v13m19-13v13m19-13v13" strokeWidth="2" />
      <path d={upper.panel()} fill="#77769a" />
      <path d="M291 58 268 69v30l23 1Z" fill="#a7a6bf" />
      <path d={upper.panel(0, 1, .36, .8)} fill="#59b7c4" />
      <path d={[.2, .4, .6, .8].map((u) => upper.column(u, .36, .8)).join("")} strokeWidth="1" />
      <path d="M186 94V89L245 56l48 17v6" fill="#bfe6f2" fillOpacity=".7" strokeWidth="1" />
      <path d="M205 79v7m20-19v7m36-12v7m16-1v6" strokeWidth="1" />
      <path d={brick.panel()} fill="#b3b1c8" />
      <path d={wing.panel()} fill="#8482a6" />
      <path d={steps(11).map((i) => brick.row((i + 1) / 12)).join("")} stroke="#a09eb9" strokeWidth=".6" fill="none" />
      <path d={steps(11).map((i) => wing.row((i + 1) / 12)).join("")} stroke="#747296" strokeWidth=".6" fill="none" />
      {([[.24, .24, .56], [.12, .5, .84], [.54, .56, .88], [.82, .32, .66]] as const).map(([u, top, bottom]) => (
        <g key={u}>
          <path d={brick.panel(u, u + .1, top, bottom)} fill="#2f9f9c" />
          <path d={brick.panel(u, u + .1, bottom - .1, bottom)} fill="#f3f4f6" />
        </g>
      ))}
      {([[.09, .5, .86], [.15, .16, .46], [.29, .24, .5], [.36, .56, .84], [.43, .2, .62], [.53, .28, .56], [.62, .5, .78], [.71, .26, .6], [.82, .44, .76], [.91, .3, .6]] as const).map(([u, top, bottom]) => (
        <g key={u}>
          <path d={wing.panel(u, u + .035, top, bottom)} fill="#2c8c98" />
          <path d={wing.panel(u, u + .035, bottom - .1, bottom)} fill="#eceef4" />
        </g>
      ))}
      <path d="M254 138h15l3 6h-15Zm28 1h14l3 5h-14Zm28 0h13l3 5h-13Z" fill="#20233c" />

      {/* Plaza and young ginkgos. */}
      <path d="M224 181q4-14 24-19t54-4h59v23Z" fill="#8fc15a" />
      <path d="M164 160h48v6h-48Z" fill="#d6cfc2" />
      <path d="M0 171h58v10H0Z" fill="#cfc7ba" />
      <path d="M216 163v-48m-5 0h10" fill="none" strokeWidth="2" />
      <Sapling x={62} y={175} scale={.92} leaf="#e3d24a" shade="#b7a52f" trunk="#6d5140" />
      <Sapling x={132} y={170} scale={.84} leaf="#d3d650" shade="#a3aa36" trunk="#6d5140" />
      <Sapling x={291} y={172} scale={.72} leaf="#f2c640" shade="#c99427" trunk="#6d5140" />
      <Sapling x={346} y={180} scale={.94} leaf="#e8b43a" shade="#bd8327" trunk="#6d5140" />
      <path d="M237 151h11v26h-11Z" fill="#f3f4f6" />
      <path d="M237 151h11v14h-11Z" fill="#1e3a7a" />
    </>
  );
}

// A slender young tree whose trunk shows through loose clumps of leaves.
function Sapling({ x, y, scale, leaf, shade, trunk }: {
  x: number; y: number; scale: number; leaf: string; shade: string; trunk: string;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} strokeWidth={1.3 / scale} strokeLinecap="round">
      <path d="M-1-22q-7 5-12-1-8-1-6-8-6-5-1-11-4-7 3-11-2-8 4-11-1-8 5-10 1-9 7-10 6 2 7 10 6 3 4 10 7 3 4 11 6 5 2 11 5 7-2 11 1 8-7 8-4 5-8 1Z" fill={leaf} />
      <path d="M-13-32q3 3 6 0m-7-15q3 3 6 0M5-29q3 3 6 0M7-45q3 3 6 0M-8-62q3 3 6 0m5 4q3 3 6 0M-3-76q3 3 5 0" fill="none" stroke={shade} strokeWidth="2" />
      <path d="m0-32-9-9m9-4 8-8m-8-3-6-6" fill="none" stroke={trunk} strokeWidth="1.6" />
      <path d="M-2 0-.6-70h1.2L2 0Z" fill={trunk} strokeWidth={.8 / scale} />
    </g>
  );
}
