import React from "react";
import { Card, Typography } from "antd";
import {
  FaIdCard,
  FaCheckCircle,
  FaInfoCircle,
} from "react-icons/fa";

const { Title, Text } = Typography;

export interface PermitFeeRequirement {
  isRequired?: boolean;
}

export interface PermitDetails {
  name?: string;
  shortCode?: string;
  fees?: {
    domestic?: PermitFeeRequirement;
    saarc?: PermitFeeRequirement;
    foreign?: PermitFeeRequirement;
  };
  rules?: {
    isGuideMandatory?: boolean;
  };
  notes?: string[];
  slug?: string;
}

export interface TrekPermitEntry {
  permit?: PermitDetails | null;
  source?: "trek_blog" | "region" | "both";
  inheritedFromRegion?: {
    name?: string;
    slug?: string;
  } | null;
  inheritedFromRegions?: Array<{
    name?: string;
    slug?: string;
  }>;
  isMandatory?: boolean;
  feePreview?: {
    domestic?: PermitFeeRequirement;
    saarc?: PermitFeeRequirement;
    foreign?: PermitFeeRequirement;
  };
}

interface TrekPermitsCardProps {
  permits?: TrekPermitEntry[];
  permitNotes?: string | null;
}

const TRAVELER_TYPES: Array<{
  key: "foreign" | "saarc" | "domestic";
  label: string;
}> = [
  { key: "foreign", label: "International Tourists" },
  { key: "saarc", label: "SAARC Nationals" },
  { key: "domestic", label: "Domestic" },
];

function getRequiredTravelers(entry: TrekPermitEntry): string[] {
  const fees = entry.permit?.fees;
  const preview = entry.feePreview;

  return TRAVELER_TYPES.filter(({ key }) => {
    const required = fees?.[key]?.isRequired ?? preview?.[key]?.isRequired;
    return required === true;
  }).map(({ label }) => label);
}

const TrekPermitsCard: React.FC<TrekPermitsCardProps> = ({
  permits,
  permitNotes,
}) => {
  const validPermits = (Array.isArray(permits) ? permits : []).filter(
    (entry) => Boolean(entry?.permit?.name || entry?.permit?.shortCode),
  );
  const trimmedPermitNotes =
    typeof permitNotes === "string" ? permitNotes.trim() : "";

  if (validPermits.length === 0 && !trimmedPermitNotes) {
    return null;
  }

  return (
    <Card
      bordered={false}
      className="trek-permits-card"
      style={{
        borderRadius: "16px",
        marginBottom: "24px",
        boxShadow: "0 4px 20px rgba(0, 0, 0, 0.04)",
      }}
      styles={{ body: { padding: "22px 24px" } }}
    >
      {/* Header */}
      <div className="trek-permits-header">
        <div className="trek-permits-title-group">
          <div className="trek-permits-icon-badge" aria-hidden="true">
            <FaIdCard />
          </div>
          <div>
            <Title
              level={4}
              style={{
                margin: 0,
                fontSize: "18px",
                fontWeight: 700,
                color: "#1e293b",
                lineHeight: 1.25,
              }}
            >
              Trek Permits
            </Title>
            <Text style={{ fontSize: "13px", color: "#64748b" }}>
              Entry requirements and essential notes for this trail
            </Text>
          </div>
        </div>

        {validPermits.length > 0 && (
          <span className="trek-permits-count-pill">
            {validPermits.length}{" "}
            {validPermits.length === 1 ? "Permit" : "Permits"}
          </span>
        )}
      </div>

      {/* Trek-level permit notes */}
      {trimmedPermitNotes && (
        <div className="trek-permits-note-banner" role="note">
          <FaInfoCircle className="trek-permits-note-icon" />
          <div className="trek-permits-note-text">{trimmedPermitNotes}</div>
        </div>
      )}

      {/* Permits List */}
      {validPermits.length > 0 && (
        <div
          className={`trek-permits-grid ${
            validPermits.length === 1 ? "trek-permits-grid--single" : ""
          }`}
        >
          {validPermits.map((entry, index) => {
            const permit = entry.permit!;
            const requiredTravelers = getRequiredTravelers(entry);
            const notes = Array.isArray(permit.notes)
              ? permit.notes
                  .map((note) => (typeof note === "string" ? note.trim() : ""))
                  .filter(Boolean)
              : [];

            return (
              <div
                key={permit.slug || permit.shortCode || `${permit.name}-${index}`}
                className="trek-permit-item"
              >
                {/* Short Code */}
                {permit.shortCode && (
                  <div className="trek-permit-item-badges">
                    <span className="trek-permit-shortcode">
                      {permit.shortCode}
                    </span>
                  </div>
                )}

                {/* Permit Name */}
                {permit.name && (
                  <div className="trek-permit-name">{permit.name}</div>
                )}

                {/* Traveler Types Required */}
                {requiredTravelers.length > 0 && (
                  <div className="trek-permit-travelers-block">
                    <span className="trek-permit-section-label">
                      Required for
                    </span>
                    <div className="trek-permit-traveler-list">
                      {requiredTravelers.map((travelerLabel) => (
                        <span
                          key={travelerLabel}
                          className="trek-permit-traveler-chip"
                        >
                          <FaCheckCircle className="trek-permit-traveler-check" />
                          {travelerLabel}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Notes inside permit */}
                {notes.length > 0 && (
                  <div className="trek-permit-notes-block">
                    <ul className="trek-permit-notes-list">
                      {notes.map((note, noteIdx) => (
                        <li key={noteIdx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <style>{`
        .trek-permits-card {
          border: 1px solid #e2e8f0;
          background: #ffffff;
        }
        .trek-permits-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 16px;
        }
        .trek-permits-title-group {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .trek-permits-icon-badge {
          width: 38px;
          height: 38px;
          border-radius: 11px;
          background: #ecfdf5;
          color: #059669;
          border: 1px solid #d1fae5;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 17px;
          flex-shrink: 0;
        }
        .trek-permits-count-pill {
          display: inline-flex;
          align-items: center;
          padding: 4px 12px;
          border-radius: 999px;
          background: #f1f5f9;
          color: #334155;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.2px;
        }
        .trek-permits-note-banner {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          padding: 12px 14px;
          margin-bottom: 16px;
          border-radius: 12px;
          background: #fffbeb;
          border: 1px solid #fde68a;
          color: #78350f;
          font-size: 13.5px;
          line-height: 1.55;
        }
        .trek-permits-note-icon {
          color: #d97706;
          font-size: 15px;
          margin-top: 3px;
          flex-shrink: 0;
        }
        .trek-permits-note-text {
          font-weight: 500;
        }
        .trek-permits-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 14px;
        }
        .trek-permits-grid--single {
          grid-template-columns: 1fr;
        }
        .trek-permit-item {
          display: flex;
          flex-direction: column;
          padding: 16px 18px;
          border-radius: 14px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .trek-permit-item:hover {
          border-color: #cbd5e1;
          box-shadow: 0 6px 16px rgba(15, 23, 42, 0.05);
        }
        .trek-permit-item-badges {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          flex-wrap: wrap;
          margin-bottom: 10px;
        }
        .trek-permit-shortcode {
          display: inline-flex;
          align-items: center;
          padding: 3px 9px;
          border-radius: 6px;
          background: #0f766e;
          color: #ffffff;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.7px;
          text-transform: uppercase;
        }
        .trek-permit-name {
          font-size: 15px;
          font-weight: 700;
          color: #1e293b;
          line-height: 1.38;
          margin-bottom: 12px;
        }
        .trek-permit-travelers-block {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .trek-permit-section-label {
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0.8px;
          text-transform: uppercase;
          color: #64748b;
        }
        .trek-permit-traveler-list {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .trek-permit-traveler-chip {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 10px;
          border-radius: 999px;
          background: #ffffff;
          border: 1px solid #d1fae5;
          color: #065f46;
          font-size: 12px;
          font-weight: 600;
        }
        .trek-permit-traveler-check {
          color: #10b981;
          font-size: 11px;
          flex-shrink: 0;
        }
        .trek-permit-notes-block {
          margin-top: 12px;
          padding-top: 10px;
          border-top: 1px dashed #e2e8f0;
        }
        .trek-permit-notes-list {
          margin: 0;
          padding-left: 16px;
          color: #475569;
          font-size: 12.5px;
          line-height: 1.55;
        }
        .trek-permit-notes-list li + li {
          margin-top: 4px;
        }
        @media (max-width: 768px) {
          .trek-permits-grid {
            grid-template-columns: 1fr;
          }
          .trek-permits-card .ant-card-body {
            padding: 18px !important;
          }
        }
      `}</style>
    </Card>
  );
};

export default TrekPermitsCard;
