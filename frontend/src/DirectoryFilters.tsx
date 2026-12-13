import CustomerExport from "./CustomerExport";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useRead } from "./data";
import { Status } from "./ui";

export type Filters = Partial<Record<"contract" | "consent" | "product" | "inactiveDays" | "sort", string>>;

export default function DirectoryFilters({ filters, change, version, q }: {
  q: string; filters: Filters; change: (value: Filters) => void; version: number;
}) {
  const count = Object.keys(filters).length;
  const [expanded, setExpanded] = useState(count > 0);
  const [attempt, retry] = useState(0);
  const { data: products, error } = useRead<string[]>(expanded ? "/api/contract-products" : null, version + attempt);
  function field(key: keyof Filters) {
    return {
      value: filters[key] ?? "",
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
        const next = { ...filters };
        const value = event.target.value;
        if (value) next[key] = value;
        else delete next[key];
        if (next.contract === "none") delete next.product;
        change(next);
      },
    };
  }
  return (
    <div className="directory-filters">
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontal size={16} /> 필터{count ? " " + count : ""}
      </button>
      {count > 0 && <button onClick={() => change({})}>필터 초기화</button>}
      <CustomerExport key={JSON.stringify([q, filters])} query={new URLSearchParams({ q, ...filters }).toString()} filtered={!!q.trim() || Object.keys(filters).some(key => key !== "sort")} />
      {expanded && <div className="filter-fields">
        <label>계약 상태
          <select {...field("contract")}>
            <option value="">전체</option>
            <option value="active">유지</option>
            <option value="cancelled">해지</option>
            <option value="none">등록 계약 없음</option>
          </select>
        </label>
        <label>상품
          <select className="native-picker" title={filters.product} {...field("product")} disabled={filters.contract === "none" || !products}>
            <option value="">전체 상품</option>
            {filters.product && !products?.includes(filters.product) && <option>{filters.product}</option>}
            {products?.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label>광고 수신
          <select {...field("consent")}>
            <option value="">전체</option>
            <option value="consented">동의</option>
            <option value="opted_out">거부</option>
            <option value="unknown">미확인</option>
          </select>
        </label>
        <label>마지막 상담
          <select {...field("inactiveDays")}>
            <option value="">전체</option>
            {[30,60,90].map(n => <option key={n} value={n}>{n}일 이상 지남</option>)}
            <option value="never">상담 기록 없음</option>
          </select>
        </label>
        <label>정렬
          <select {...field("sort")}>
            <option value="">이름순</option>
            <option value="recent">최근 상담순</option>
            <option value="oldest">오래된 상담순</option>
          </select>
        </label>
        {error && <Status error={error} retry={() => retry(n => n + 1)} />}
      </div>}
    </div>
  );
}
