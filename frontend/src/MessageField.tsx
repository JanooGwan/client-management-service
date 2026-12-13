import { useId } from "react";

const limit = 1000;

export default function MessageField({
  label, value, onChange, disabled, autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="message-field">
      <div className="message-field-heading">
        <label htmlFor={id}>{label}</label>
        <span id={id + "-length"}>{value.length} / {limit.toLocaleString("ko-KR")}자</span>
      </div>
      <textarea
        id={id}
        aria-describedby={id + "-length"}
        placeholder="고객에게 보낼 내용을 입력하세요"
        value={value}
        onChange={event => onChange(event.target.value)}
        maxLength={limit}
        rows={5}
        required
        disabled={disabled}
        autoFocus={autoFocus}
      />
    </div>
  );
}
