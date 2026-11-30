import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ArrowDownRight, ArrowUpRight, AlertCircle, CheckCircle2, ShieldCheck, RefreshCw } from "lucide-react";
import { bookingsAPI } from "../../services/api";
import { useToast } from "../../components/Toast";

export default function AdjustAmountModal({ open, booking, totalPaid = 0, outstanding = 0, refundDue = 0, onClose, onSuccess }) {
  const { addToast } = useToast();
  const [loading, setLoading] = useState(false);

  const [type, setType] = useState("reduce"); // 'reduce' | 'increase'
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [adjustmentDate, setAdjustmentDate] = useState(new Date().toISOString().split("T")[0]);
  const [handleImmediate, setHandleImmediate] = useState(false);
  const [paymentMode, setPaymentMode] = useState("Cash");
  const [referenceNumber, setReferenceNumber] = useState("");

  const oldTotal = Number(booking?.totalAmount) || 0;
  const numAmount = Number(amount) || 0;
  const newTotal = type === "reduce" ? Math.max(0, oldTotal - numAmount) : oldTotal + numAmount;
  const delta = type === "reduce" ? -numAmount : numAmount;

  // New balance projections
  const balanceDiff = newTotal - totalPaid;
  const projectedOutstanding = balanceDiff > 0 ? balanceDiff : 0;
  const projectedRefundDue = balanceDiff < 0 ? Math.abs(balanceDiff) : 0;

  useEffect(() => {
    if (open) {
      setAmount("");
      setReason("");
      setAdjustmentDate(new Date().toISOString().split("T")[0]);
      setReferenceNumber("");
      setHandleImmediate(false);
    }
  }, [open]);

  if (!open || !booking) return null;

  const reducePresets = [
    "Management Concession / Discount",
    "AC / Electrical Issue Compensation",
    "Service Shortfall Compensation",
    "Dispute Settlement",
    "Guest Count / Timing Reduction",
  ];

  const increasePresets = [
    "Overtime / Extra Hours Charge",
    "Generator & Diesel Extra",
    "Post-Event Cleaning Charge",
    "Property / Equipment Damage Fine",
    "Extra Amenities / Stage Lighting",
  ];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!numAmount || numAmount <= 0) {
      addToast("Please enter a valid adjustment amount greater than zero", "error");
      return;
    }

    if (!reason.trim()) {
      addToast("Please provide a reason for the adjustment (required for audit & accounts)", "error");
      return;
    }

    setLoading(true);
    try {
      await bookingsAPI.adjustAmount(booking._id || booking.id, {
        amount: numAmount,
        type,
        reason: reason.trim(),
        adjustmentDate,
        handleImmediate,
        paymentMode,
        referenceNumber,
      });

      addToast(
        type === "reduce"
          ? `Booking amount reduced by ₹${numAmount.toLocaleString()} successfully.`
          : `Booking amount increased by ₹${numAmount.toLocaleString()} successfully.`,
        "success"
      );
      onSuccess();
    } catch (err) {
      console.error(err);
      addToast(err.response?.data?.message || "Failed to adjust booking amount", "error");
    } finally {
      setLoading(false);
    }
  };

  const formatMoney = (v) => `₹${Number(v || 0).toLocaleString()}`;

  return (
    <AnimatePresence>
      <div style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{ position: "absolute", inset: 0, background: "rgba(15, 23, 42, 0.55)", backdropFilter: "blur(4px)" }}
        />

        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          style={{
            width: "100%",
            maxWidth: 580,
            background: "#fff",
            borderRadius: 20,
            boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            position: "relative",
            zIndex: 1,
            display: "flex",
            flexDirection: "column",
            maxHeight: "92vh",
            overflow: "hidden",
            fontFamily: "'DM Sans', sans-serif",
          }}
        >
          {/* Header */}
          <div style={{ padding: "20px 24px", borderBottom: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, color: "#0f172a" }}>Adjust Booking Amount</h2>
                <span style={{ background: "#f1f5f9", color: "#475569", padding: "2px 8px", borderRadius: 4, fontSize: 11, fontWeight: 700 }}>
                  Ref: {booking.bookingId}
                </span>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#64748b" }}>
                {booking.Customer?.name || booking.customerName} • Current Total: {formatMoney(oldTotal)}
              </p>
            </div>
            <button
              onClick={onClose}
              style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: 6, cursor: "pointer", color: "#64748b", display: "flex" }}
            >
              <X size={18} />
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", overflowY: "auto", flex: 1, padding: "20px 24px", gap: 18 }}>
            
            {/* Adjustment Type Selector */}
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", textTransform: "uppercase", marginBottom: 8 }}>
                Adjustment Type
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setType("reduce")}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 12,
                    border: type === "reduce" ? "2px solid #ef4444" : "1px solid #e2e8f0",
                    background: type === "reduce" ? "#fef2f2" : "#f8fafc",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800, color: type === "reduce" ? "#b91c1c" : "#334155", fontSize: 14 }}>
                    <ArrowDownRight size={16} /> Reduce Amount
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                    Concession, post-event discount, or dispute refund. Generates Credit Note.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setType("increase")}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 12,
                    border: type === "increase" ? "2px solid #059669" : "1px solid #e2e8f0",
                    background: type === "increase" ? "#ecfdf5" : "#f8fafc",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800, color: type === "increase" ? "#047857" : "#334155", fontSize: 14 }}>
                    <ArrowUpRight size={16} /> Increase Amount
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                    Overtime, damage penalty, or extra services. Generates Debit Note.
                  </div>
                </button>
              </div>
            </div>

            {/* Inputs: Amount & Date */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                  Adjustment Amount (₹) <span style={{ color: "#ef4444" }}>*</span>
                </label>
                <div style={{ position: "relative" }}>
                  <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#64748b", fontWeight: 700 }}>₹</span>
                  <input
                    type="number"
                    min="1"
                    placeholder="e.g. 5000"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                    style={{
                      width: "100%",
                      padding: "10px 12px 10px 28px",
                      borderRadius: 10,
                      border: "1px solid #cbd5e1",
                      fontSize: 15,
                      fontWeight: 700,
                      boxSizing: "border-box",
                      outline: "none",
                    }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                  Adjustment Date
                </label>
                <input
                  type="date"
                  value={adjustmentDate}
                  onChange={(e) => setAdjustmentDate(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid #cbd5e1",
                    fontSize: 14,
                    boxSizing: "border-box",
                    outline: "none",
                  }}
                />
              </div>
            </div>

            {/* Live Calculation Impact Box */}
            {numAmount > 0 && (
              <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 12, padding: "12px 16px" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 8 }}>
                  Live Financial Impact
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, textAlign: "center" }}>
                  <div style={{ background: "#fff", padding: "8px 10px", borderRadius: 8, border: "1px solid #f1f5f9" }}>
                    <div style={{ fontSize: 11, color: "#64748b" }}>New Booking Total</div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: "#0f172a", marginTop: 2 }}>
                      {formatMoney(newTotal)}
                    </div>
                  </div>
                  <div style={{ background: "#fff", padding: "8px 10px", borderRadius: 8, border: "1px solid #f1f5f9" }}>
                    <div style={{ fontSize: 11, color: "#64748b" }}>Total Paid</div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: "#16a34a", marginTop: 2 }}>
                      {formatMoney(totalPaid)}
                    </div>
                  </div>
                  <div style={{ background: "#fff", padding: "8px 10px", borderRadius: 8, border: "1px solid #f1f5f9" }}>
                    <div style={{ fontSize: 11, color: projectedRefundDue > 0 ? "#b45309" : "#64748b" }}>
                      {projectedRefundDue > 0 ? "Refund Due" : "Outstanding"}
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: projectedRefundDue > 0 ? "#d97706" : (projectedOutstanding > 0 ? "#dc2626" : "#16a34a"), marginTop: 2 }}>
                      {projectedRefundDue > 0 ? formatMoney(projectedRefundDue) : formatMoney(projectedOutstanding)}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Reason Presets */}
            <div>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                Preset Reasons (click to select)
              </label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(type === "reduce" ? reducePresets : increasePresets).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReason(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 100,
                      border: reason === preset ? "1px solid #0f172a" : "1px solid #e2e8f0",
                      background: reason === preset ? "#0f172a" : "#f8fafc",
                      color: reason === preset ? "#fff" : "#475569",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                      transition: "all 0.1s ease",
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Reason Textarea */}
            <div>
              <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
                Detailed Reason / Note <span style={{ color: "#ef4444" }}>*</span>
              </label>
              <textarea
                rows={2}
                placeholder="State reason for amount change, who authorized it, and details..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  boxSizing: "border-box",
                  outline: "none",
                  resize: "vertical",
                  fontFamily: "inherit",
                }}
              />
            </div>

            {/* Immediate Settlement Option */}
            <div style={{ borderTop: "1px dashed #e2e8f0", paddingTop: 14 }}>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={handleImmediate}
                  onChange={(e) => setHandleImmediate(e.target.checked)}
                  style={{ marginTop: 2 }}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                    {type === "reduce"
                      ? "Process immediate refund payout to customer now"
                      : "Record immediate payment collection from customer now"}
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    {type === "reduce"
                      ? "Will record cash/bank payout voucher, deduct cash/bank balance, and clear customer credit."
                      : "Will record receipt voucher and add to cash/bank book immediately."}
                  </div>
                </div>
              </label>

              {handleImmediate && (
                <div style={{ marginTop: 12, padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                      Payment Method
                    </label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "1px solid #cbd5e1",
                        fontSize: 13,
                        background: "#fff",
                      }}
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI / Google Pay</option>
                      <option value="Bank Transfer">Bank Transfer / NEFT</option>
                      <option value="Card">Card</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                      Transaction / Cheque Ref
                    </label>
                    <input
                      type="text"
                      placeholder="Optional reference"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "1px solid #cbd5e1",
                        fontSize: 13,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Double-Entry Compliance Badge */}
            <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "flex-start", gap: 10 }}>
              <ShieldCheck size={18} color="#16a34a" style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 11, color: "#166534", lineHeight: 1.4 }}>
                <strong>Automated Double-Entry Accounting:</strong> Automatically generates balanced journal entries
                affecting Hall Booking Income (3001) & Customer Outstanding (1005). Customer Statement will be updated,
                and invoice status will be marked <strong>Revised</strong>.
              </div>
            </div>

            {/* Footer Buttons */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                style={{
                  padding: "10px 18px",
                  borderRadius: 10,
                  border: "1px solid #cbd5e1",
                  background: "#fff",
                  color: "#475569",
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                style={{
                  padding: "10px 22px",
                  borderRadius: 10,
                  border: "none",
                  background: type === "reduce" ? "#dc2626" : "#0f172a",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: loading ? "not-allowed" : "pointer",
                  opacity: loading ? 0.7 : 1,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {loading ? "Processing..." : `Confirm ${type === "reduce" ? "Amount Reduction" : "Amount Addition"}`}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
