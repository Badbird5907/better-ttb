import { useId } from "react";

import type { Faculty } from "@/stores/term";

export function FacultyArt({ faculty }: { faculty: Faculty }) {
  const arts = faculty === "ARTSC";
  const sky = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 180"
      preserveAspectRatio="xMidYMax slice"
      className="h-full w-full transition-transform duration-300 ease-out motion-safe:group-hover:scale-[1.035]"
      color={arts ? "#53352b" : "#0c1024"}
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth="1.4"
    >
      <defs>
        <linearGradient id={sky} x2="0" y2="1">
          <stop stopColor={arts ? "#85d9f6" : "#292c56"} />
          <stop offset=".7" stopColor={arts ? "#fff7cd" : "#8985c1"} />
        </linearGradient>
      </defs>
      <rect width="360" height="180" fill={`url(#${sky})`} stroke="none" />
      {arts ? <SunnyCampus /> : <StormyCampus />}

    </svg>
  );
}

function SunnyCampus() {
  return (
    <>
      <g fill="none" strokeWidth="6.4">
        {["#ff726a", "#ffa448", "#ffe163", "#65d497", "#5caaf4", "#aa87ed"].map((color, i) => {
          const r = 108 - i * 6;
          return <path key={color} stroke={color} d={`M${235 - r} 122a${r} ${r} 0 0 1 ${2 * r} 0`} />;
        })}
      </g>
      <g transform="translate(57 37) scale(.8)" strokeLinecap="round">
        {Array.from({ length: 14 }, (_, i) => (
          <path key={i} transform={`rotate(${360 * i / 14})`} d="M0-30v-8" stroke="#ffad20" strokeWidth="3.5" />
        ))}
        <circle r="25" fill="#ffdc53" stroke="#ef9623" />
        <path d="M-12 0q3-7 6 0M6 0q3-7 6 0M-5 6q5 7 10 0" fill="none" strokeWidth="2" />
        <path d="M-15 5h3m24 0h3" stroke="#ff9470" strokeWidth="4" />
      </g>
      <g fill="#fffef4" stroke="none">
        <path d="M-5 82V54q13-5 21 8 12-3 17 8 13-1 15 12Z" />
        <path d="M291 84q0-14 16-14 5-18 24-14 9-20 33-11v39Z" />
        <path d="M97 75q2-11 13-10 6-18 23-9 5-2 11 5v14Z" />
        <path d="M111 8q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9m214 7q1 7 6 8-5 1-6 8-1-7-6-8 5-1 6-8" />
      </g>
      <path d="M224 65q5-2 9 4 2-7 10-7m7-6q4-1 6 3 2-5 7-5" fill="none" />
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
