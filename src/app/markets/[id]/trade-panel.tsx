"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { quoteYes, quoteNo, priceYes, priceNo, maxYesSharesForBudget, maxNoSharesForBudget } from "@/lib/lmsr";

type Props = {
  marketId: string;
  qYes: number;
  qNo: number;
  bParam: number;
  balance: number;
  myYes: number;
  myNo: number;
};

type Mode = "market" | "limit" | "short";

const QUICK_AMOUNTS = [5, 10, 25, 100];

export function TradePanel({ marketId, qYes: initialQYes, qNo: initialQNo, bParam, balance: initialBalance, myYes: initialMyYes, myNo: initialMyNo }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("market");
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [tradeMode, setTradeMode] = useState<"buy" | "sell">("buy");
  const [inputType, setInputType] = useState<"shares" | "budget">("budget");
  const [shares, setShares] = useState<number>(0);
  const [budget, setBudget] = useState<number>(10);

  // Limit-order specific
  const [limitOrderType, setLimitOrderType] = useState<"limit_buy" | "limit_sell" | "stop_loss" | "take_profit">("limit_buy");
  const [triggerPct, setTriggerPct] = useState<number>(50);
  const [expiresInDays, setExpiresInDays] = useState<number>(30);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);

  const [qYes, setQYes] = useState(initialQYes);
  const [qNo, setQNo] = useState(initialQNo);
  const [balance, setBalance] = useState(initialBalance);
  const [myYes, setMyYes] = useState(initialMyYes);
  const [myNo, setMyNo] = useState(initialMyNo);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch(`/api/markets/${marketId}/state`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { qYes: number; qNo: number; balance?: number; myYes?: number; myNo?: number };
        if (cancelled) return;
        const newPx = priceYes(j.qYes, j.qNo, bParam);
        const oldPx = priceYes(qYes, qNo, bParam);
        if (Math.abs(newPx - oldPx) > 0.001) {
          setFlash(true);
          setTimeout(() => setFlash(false), 800);
        }
        setQYes(j.qYes);
        setQNo(j.qNo);
        if (j.balance != null) setBalance(j.balance);
        if (j.myYes != null) setMyYes(j.myYes);
        if (j.myNo != null) setMyNo(j.myNo);
      } catch { /* swallow */ }
    }
    const id = setInterval(load, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [marketId, bParam, qYes, qNo]);

  const px = priceYes(qYes, qNo, bParam);
  const pxYes = px;
  const pxNo = 1 - px;

  const actualShares = useMemo(() => {
    if (inputType === "shares") return Math.max(0, shares);
    if (tradeMode === "buy") {
      if (side === "yes") return Math.max(0, maxYesSharesForBudget(qYes, qNo, bParam, budget));
      return Math.max(0, maxNoSharesForBudget(qYes, qNo, bParam, budget));
    }
    return Math.max(0, side === "yes" ? Math.min(myYes, budget / Math.max(0.01, pxYes)) : Math.min(myNo, budget / Math.max(0.01, pxNo)));
  }, [inputType, shares, budget, tradeMode, side, qYes, qNo, bParam, myYes, myNo, pxYes, pxNo]);

  const quote = useMemo(() => {
    const s = tradeMode === "buy" ? actualShares : -actualShares;
    if (side === "yes") return quoteYes(qYes, qNo, bParam, s);
    return quoteNo(qYes, qNo, bParam, s);
  }, [side, tradeMode, actualShares, qYes, qNo, bParam]);

  const sideKey = `${tradeMode}_${side}` as "buy_yes" | "buy_no" | "sell_yes" | "sell_no";

  // ---- submit handlers per mode ----

  async function submitMarket() {
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      if (actualShares <= 0.01) throw new Error("amount too small");
      const res = await fetch(`/api/markets/${marketId}/trade`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ side: sideKey, shares: actualShares }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "trade failed");
      if (data.market) { setQYes(data.market.qYes); setQNo(data.market.qNo); }
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      if (data.newPosition) { setMyYes(data.newPosition.yesShares ?? 0); setMyNo(data.newPosition.noShares ?? 0); }
      setSuccess(`✓ ${tradeMode === "buy" ? "Bought" : "Sold"} ${actualShares.toFixed(2)} ${side.toUpperCase()} for ${Math.abs(quote.cost).toFixed(2)}p`);
      setFlash(true);
      setTimeout(() => setFlash(false), 800);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function submitLimit() {
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      if (actualShares <= 0.01) throw new Error("shares too small");
      // For limit orders we need a side — derive from order type
      let computedSide: "buy_yes" | "buy_no" | "sell_yes" | "sell_no" = sideKey;
      if (limitOrderType === "limit_buy") computedSide = side === "yes" ? "buy_yes" : "buy_no";
      else if (limitOrderType === "limit_sell") computedSide = side === "yes" ? "sell_yes" : "sell_no";
      else if (limitOrderType === "stop_loss") computedSide = side === "yes" ? "sell_yes" : "sell_no";
      else if (limitOrderType === "take_profit") computedSide = side === "yes" ? "sell_yes" : "sell_no";

      const res = await fetch(`/api/markets/${marketId}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderType: limitOrderType,
          side: computedSide,
          shares: actualShares,
          triggerPrice: Math.max(0.01, Math.min(0.99, triggerPct / 100)),
          expiresInDays,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "order failed");
      setSuccess(`✓ ${limitOrderType.replace("_", " ").toUpperCase()} order created — ${actualShares.toFixed(2)} ${side.toUpperCase()} @ ${triggerPct}%`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function submitShort() {
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      if (actualShares <= 0.01) throw new Error("shares too small");
      const res = await fetch(`/api/markets/${marketId}/short`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ side, shares: actualShares }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "short failed");
      setSuccess(`✓ Opened short on ${actualShares.toFixed(2)} ${side.toUpperCase()} shares (interest accrues hourly)`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  function submit() {
    if (mode === "market") submitMarket();
    else if (mode === "limit") submitLimit();
    else submitShort();
  }

  const insufficient = mode === "market" && tradeMode === "buy" && quote.cost > balance + 1e-9;
  const sellingTooMany = mode === "market" && tradeMode === "sell" && (
    (side === "yes" && actualShares > myYes + 1e-9) ||
    (side === "no" && actualShares > myNo + 1e-9)
  );

  return (
    <div className={`rh-panel ${flash ? "flash" : ""}`}>
      {/* TOP — mode tabs */}
      <div className="rh-mode-tabs">
        <button className={mode === "market" ? "active" : ""} onClick={() => setMode("market")}>Market</button>
        <button className={mode === "limit" ? "active" : ""} onClick={() => setMode("limit")}>Limit / Stop</button>
        <button className={mode === "short" ? "active" : ""} onClick={() => setMode("short")}>Short</button>
      </div>

      {/* PRICE row */}
      <div className="rh-prices">
        <button className={`rh-price-btn rh-yes ${side === "yes" ? "active" : ""}`} onClick={() => setSide("yes")}>
          <div className="rh-price-label">YES</div>
          <div className="rh-price-value tabular">{(pxYes * 100).toFixed(1)}%</div>
        </button>
        <button className={`rh-price-btn rh-no ${side === "no" ? "active" : ""}`} onClick={() => setSide("no")}>
          <div className="rh-price-label">NO</div>
          <div className="rh-price-value tabular">{(pxNo * 100).toFixed(1)}%</div>
        </button>
      </div>

      {/* MODE-specific controls */}
      {mode === "market" && (
        <>
          <div className="rh-mode-row">
            <button className={`rh-mode ${tradeMode === "buy" ? "active" : ""}`} onClick={() => setTradeMode("buy")}>Buy</button>
            <button
              className={`rh-mode ${tradeMode === "sell" ? "active" : ""}`}
              onClick={() => setTradeMode("sell")}
              disabled={(side === "yes" && myYes <= 0) || (side === "no" && myNo <= 0)}
            >
              Sell {side === "yes" ? `(${myYes.toFixed(0)})` : `(${myNo.toFixed(0)})`}
            </button>
          </div>
          <AmountInput
            inputType={inputType}
            setInputType={setInputType}
            shares={shares}
            setShares={setShares}
            budget={budget}
            setBudget={setBudget}
            balance={balance}
            mode={tradeMode}
          />
        </>
      )}

      {mode === "limit" && (
        <>
          <div className="rh-limit-types">
            {(["limit_buy", "limit_sell", "stop_loss", "take_profit"] as const).map((t) => (
              <button
                key={t}
                className={`rh-mode ${limitOrderType === t ? "active" : ""}`}
                onClick={() => setLimitOrderType(t)}
              >
                {t.replace("_", " ")}
              </button>
            ))}
          </div>
          <div className="rh-trigger-row">
            <span className="rh-amount-prefix">Trigger when YES =</span>
            <input
              type="number"
              min={1}
              max={99}
              step={1}
              value={triggerPct}
              onChange={(e) => setTriggerPct(Math.max(1, Math.min(99, Number(e.target.value))))}
              style={{ width: 60 }}
            />
            <span className="rh-amount-suffix">%</span>
          </div>
          <div className="rh-help muted">
            {limitOrderType === "limit_buy" && `Order fires when YES drops to ${triggerPct}% or below.`}
            {limitOrderType === "limit_sell" && `Order fires when YES rises to ${triggerPct}% or above.`}
            {limitOrderType === "stop_loss" && `Sells your ${side.toUpperCase()} position if YES drops to ${triggerPct}%.`}
            {limitOrderType === "take_profit" && `Sells your ${side.toUpperCase()} position if YES reaches ${triggerPct}%.`}
          </div>
          <AmountInput
            inputType="shares"
            setInputType={() => {}}
            shares={shares}
            setShares={setShares}
            budget={budget}
            setBudget={setBudget}
            balance={balance}
            mode="buy"
          />
          <div className="rh-trigger-row">
            <span className="rh-amount-prefix">Expires in</span>
            <input
              type="number"
              min={1}
              max={365}
              step={1}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Math.max(1, Math.min(365, Number(e.target.value))))}
              style={{ width: 60 }}
            />
            <span className="rh-amount-suffix">days</span>
          </div>
        </>
      )}

      {mode === "short" && (
        <>
          <div className="rh-help muted" style={{ padding: 12 }}>
            Borrow {side.toUpperCase()} shares from the house pool, sell them now,
            buy back later. You keep the difference if the price drops.
            Hourly interest at 0.05%/hr accrues until you close.
          </div>
          <AmountInput
            inputType="shares"
            setInputType={() => {}}
            shares={shares}
            setShares={setShares}
            budget={budget}
            setBudget={setBudget}
            balance={balance}
            mode="buy"
          />
        </>
      )}

      {/* QUOTE CARD (market mode only) */}
      {mode === "market" && (
        <div className="rh-quote">
          <div className="rh-quote-row"><span className="rh-k">{tradeMode === "buy" ? "Cost" : "Receive"}</span><span className="rh-v tabular">{Math.abs(quote.cost).toFixed(2)}p</span></div>
          <div className="rh-quote-row"><span className="rh-k">Shares</span><span className="rh-v tabular">{actualShares.toFixed(2)}</span></div>
          <div className="rh-quote-row"><span className="rh-k">YES → after</span><span className="rh-v tabular">{(quote.priceYesAfter * 100).toFixed(1)}%</span></div>
          <div className="rh-quote-row"><span className="rh-k">Balance after</span><span className="rh-v tabular">{(balance - quote.cost).toFixed(2)}p</span></div>
        </div>
      )}

      {error && <div className="error rh-msg">{error}</div>}
      {success && <div className="success rh-msg">{success}</div>}
      {insufficient && <div className="error rh-msg">Insufficient balance.</div>}
      {sellingTooMany && <div className="error rh-msg">You don&apos;t own that many shares.</div>}

      <button
        className={`rh-submit ${side}`}
        disabled={submitting || actualShares <= 0.01 || insufficient || sellingTooMany}
        onClick={submit}
      >
        {submitting
          ? "submitting…"
          : mode === "market"
            ? `${tradeMode === "buy" ? "Buy" : "Sell"} ${actualShares.toFixed(actualShares < 10 ? 2 : 0)} ${side.toUpperCase()}`
            : mode === "limit"
              ? `Place ${limitOrderType.replace("_", " ")} order`
              : `Open SHORT on ${actualShares.toFixed(actualShares < 10 ? 2 : 0)} ${side.toUpperCase()}`}
      </button>
    </div>
  );
}

function AmountInput({
  inputType, setInputType, shares, setShares, budget, setBudget, balance, mode,
}: {
  inputType: "shares" | "budget";
  setInputType: (v: "shares" | "budget") => void;
  shares: number; setShares: (n: number) => void;
  budget: number; setBudget: (n: number) => void;
  balance: number; mode: "buy" | "sell";
}) {
  return (
    <>
      {setInputType !== (() => {}) && (
        <div className="rh-input-tabs">
          <button className={inputType === "budget" ? "active" : ""} onClick={() => setInputType("budget")}>Spend</button>
          <button className={inputType === "shares" ? "active" : ""} onClick={() => setInputType("shares")}>Shares</button>
        </div>
      )}

      {inputType === "budget" ? (
        <>
          <div className="rh-amount">
            <span className="rh-amount-prefix">{mode === "buy" ? "Spend" : "Receive"}</span>
            <input
              type="number" min={0} step={1} value={budget}
              onChange={(e) => setBudget(Math.max(0, Number(e.target.value)))}
            />
            <span className="rh-amount-suffix">p</span>
          </div>
          <div className="rh-quick">
            {QUICK_AMOUNTS.map((amt) => (
              <button key={amt} type="button" onClick={() => setBudget(amt)} className={budget === amt ? "active" : ""}>
                {amt}p
              </button>
            ))}
            <button type="button" onClick={() => setBudget(Math.floor(balance))}>MAX</button>
          </div>
        </>
      ) : (
        <>
          <div className="rh-amount">
            <span className="rh-amount-prefix">Shares</span>
            <input
              type="number" min={0} step={1} value={shares}
              onChange={(e) => setShares(Math.max(0, Number(e.target.value)))}
            />
          </div>
          <div className="rh-quick">
            {[1, 5, 10, 50].map((amt) => (
              <button key={amt} type="button" onClick={() => setShares(amt)} className={shares === amt ? "active" : ""}>
                {amt}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
