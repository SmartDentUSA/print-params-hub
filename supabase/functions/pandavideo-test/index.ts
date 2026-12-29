import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { requireStaffOrService } from "../_shared/require-staff.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  // Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const PANDAVIDEO_API_KEY = Deno.env.get("PANDAVIDEO_API_KEY");
    if (!PANDAVIDEO_API_KEY) {
      throw new Error("❌ PANDAVIDEO_API_KEY not configured");
    }

    const { action, videoId, page = 1, limit = 10, startDate, endDate, extraParams, rawPath } = await req.json();
    
    const baseUrl = "https://api-v2.pandavideo.com.br";
    let url = "";
    let description = "";

    const buildQuery = (params: Record<string, any> | undefined) => {
      if (!params || Object.keys(params).length === 0) return '';
      const qs = new URLSearchParams(
        Object.entries(params).reduce((acc, [k, v]) => {
          acc[k] = typeof v === 'boolean' ? String(v) : (v ?? '').toString();
          return acc;
        }, {} as Record<string, string>)
      ).toString();
      return `?${qs}`;
    };

    // Map actions to endpoints
    switch (action) {
      case "test_auth":
        url = `${baseUrl}/videos?page=1&limit=1`;
        description = "🔐 Testing authentication";
        break;
      
      case "list_videos":
        url = `${baseUrl}/videos?page=${page}&limit=${limit}`;
        description = `📹 Listing ${limit} videos (page ${page})`;
        break;
      
      case "get_video":
        if (!videoId) throw new Error("videoId required for get_video");
        url = `${baseUrl}/videos/${videoId}`;
        description = `🎬 Fetching video details: ${videoId}`;
        break;
      
      case "get_analytics":
        if (!videoId) throw new Error("videoId required for get_analytics");
        
        // Calcular datas: últimos 30 dias por padrão
        const end = endDate || new Date().toISOString().split('T')[0];
        const start = startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
          .toISOString().split('T')[0];
        
        url = `${baseUrl}/analytics/traffic?video_id=${videoId}&start_date=${start}&end_date=${end}`;
        description = `📊 Fetching analytics: ${videoId} (${start} to ${end})`;
        break;

      case "get_general_analytics":
        if (!videoId) throw new Error("videoId required for get_general_analytics");
        url = `https://data.pandavideo.com/general/${videoId}`;
        description = `📊 Fetching general analytics (views/plays): ${videoId}`;
        break;

      case "get_retention":
        if (!videoId) throw new Error("videoId required for get_retention");
        url = `https://data.pandavideo.com/retention/${videoId}`;
        description = `📈 Fetching retention data: ${videoId}`;
        break;
      
      case "list_folders":
        url = `${baseUrl}/folders`;
        description = "📁 Listing folders";
        break;
      
      case "get_video_with_params":
        if (!videoId) throw new Error("videoId required for get_video_with_params");
        url = `${baseUrl}/videos/${videoId}${buildQuery(extraParams)}`;
        description = `🎬 Fetching video details with params: ${videoId}`;
        break;

      case "get_video_metadata":
        if (!videoId) throw new Error("videoId required for get_video_metadata");
        url = `${baseUrl}/videos/${videoId}/metadata`;
        description = `🧾 Fetching video metadata: ${videoId}`;
        break;

      case "get_subtitles_info":
        if (!videoId) throw new Error("videoId required for get_subtitles_info");
        url = `${baseUrl}/subtitles/${videoId}`;
        description = `📝 Fetching subtitles info: ${videoId}`;
        break;
      
      case "get_subtitle":
        if (!videoId) throw new Error("videoId required for get_subtitle");
        const lang = extraParams?.srclang || 'pt-BR';
        url = `${baseUrl}/subtitles/${videoId}/${lang}`;
        description = `📝 Fetching subtitle ${lang}: ${videoId}`;
        break;

      case "raw_get":
        if (!rawPath) throw new Error("rawPath required for raw_get");
        url = `${baseUrl}/${rawPath.replace(/^\/+/, '')}`;
        description = `🔗 Raw GET: /${rawPath.replace(/^\/+/, '')}`;
        break;
      
      default:
        throw new Error(`Unknown action: ${action}`);
    }

    console.log(`🔍 ${description}`);
    console.log(`📡 Calling: ${url}`);

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": PANDAVIDEO_API_KEY,
        "Content-Type": "application/json",
      },
    });

    const responseText = await response.text();
    console.log(`📥 Response status: ${response.status}`);
    console.log(`📦 Response preview: ${responseText.substring(0, 500)}${responseText.length > 500 ? '...' : ''}`);

    let data;
    try {
      data = JSON.parse(responseText);
    } catch (e) {
      console.error("Failed to parse JSON response:", e);
      data = { raw: responseText };
    }

    // Log structured data for debugging
    if (response.ok) {
      console.log("✅ Request successful");
      if (data.videos) {
        console.log(`📊 Found ${data.videos.length} videos`);
      }
      if (data.total) {
        console.log(`📊 Total videos available: ${data.total}`);
      }
    } else {
      console.error("❌ Request failed:", response.status, response.statusText);
    }

    return new Response(
      JSON.stringify({
        success: response.ok,
        status: response.status,
        statusText: response.statusText,
        action,
        description,
        url: url.replace(PANDAVIDEO_API_KEY, "***"), // Hide API key in response
        data,
        timestamp: new Date().toISOString(),
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error("❌ Error in pandavideo-test:", error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
        timestamp: new Date().toISOString(),
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
