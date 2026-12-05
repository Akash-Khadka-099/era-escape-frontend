import React, { useEffect, useState } from "react";
import { PictureOutlined } from "@ant-design/icons";

interface PhotoStageProps {
  src: string;
  alt: string;
}

/**
 * Renders standard photos with high fidelity object-fit, smooth fade animation,
 * and a clean dark fallback state when no photo is available or loading fails.
 */
const PhotoStage: React.FC<PhotoStageProps> = ({ src, alt }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  if (!src || imgError) {
    return (
      <div className="vt-photo-stage vt-empty-stage" role="status">
        <PictureOutlined style={{ fontSize: 38, color: "#475569" }} />
        <p className="vt-psv-overlay-title" style={{ marginTop: 12 }}>
          {src ? "Photo unavailable" : "No standard photo for this stop"}
        </p>
        <span className="vt-psv-overlay-subtitle">
          {alt ? `Switch to 360° or select another stop from the route list.` : ""}
        </span>
      </div>
    );
  }

  return (
    <div className="vt-photo-stage">
      <img
        src={src}
        alt={alt}
        className="vt-main-image"
        loading="eager"
        onError={() => setImgError(true)}
      />
    </div>
  );
};

export default React.memo(PhotoStage);
