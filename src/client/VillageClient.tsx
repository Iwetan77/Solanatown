"use client";
import dynamic from "next/dynamic";

const Village = dynamic(() => import("./Village"), { ssr: false, loading: () => <div className="loading">Surveying the long tail…</div> });

export default function VillageClient() {
  return <Village />;
}
