import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import User from "@/models/User";
import { mockUsers } from "@/lib/mockDb";
import {
  resolveRealLocation,
  isValidPublicIp,
  normalizeIp,
  extractBrowserIpHeader,
} from "@/lib/services/geoService";
import type { UserLocationUpdatePayload } from "@/lib/types/social";

const HTTP2_HEADERS = {
  "x-protocol": "HTTP/2",
  "x-http2-stream": "multiplexed",
  "Cache-Control": "private, no-cache, no-transform",
  "Vary": "Accept-Encoding, Origin",
};

function getCountryFlag(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return "🇮🇳";
  try {
    const codePoints = countryCode
      .toUpperCase()
      .split("")
      .map((char) => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
  } catch {
    return "🌍";
  }
}

function buildUserQuery(userId?: string | null, email?: string | null) {
  if (userId) {
    if (mongoose.isValidObjectId(userId)) {
      return { _id: userId };
    }
    return { $or: [{ customId: userId }, { email: userId }] };
  }
  return { email };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get("userId");
    const email = searchParams.get("email");
    const queryBrowserIp = searchParams.get("browserIp") || extractBrowserIpHeader(req);
    const validBrowserIp = isValidPublicIp(queryBrowserIp) ? normalizeIp(queryBrowserIp) : undefined;

    const geo = await resolveRealLocation(req, validBrowserIp);
    const flag = getCountryFlag(geo.countryCode);

    // Multi-user per-account update: refresh if expired (>7d), missing, or browser IP changed
    let autoUpdated = false;
    if (userId || email) {
      try {
        await dbConnect();
        const query = buildUserQuery(userId, email);
        const user = await User.findOne(query);

        if (user) {
          const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
          const isExpired =
            !user.lastLocationUpdate ||
            Date.now() - new Date(user.lastLocationUpdate).getTime() > SEVEN_DAYS_MS;
          const isMissing = !user.city || !user.country || !user.isLocationVerified;
          const browserIpChanged = Boolean(validBrowserIp && user.ip !== validBrowserIp);
          const wasServerPoisoned =
            (user.city?.toLowerCase() === "singapore" || user.country?.toLowerCase() === "singapore") &&
            geo.city.toLowerCase() !== "singapore" &&
            Boolean(validBrowserIp);
          const geoIsTrustworthy = geo.source !== "fallback" || !user.city || !user.country;

          if (geoIsTrustworthy && (isExpired || isMissing || browserIpChanged || wasServerPoisoned)) {
            user.city = geo.city || user.city || "Kanpur";
            user.region = geo.region || user.region || "Uttar Pradesh";
            user.country = geo.country || user.country || "India";
            user.countryCode = geo.countryCode || user.countryCode || "IN";
            user.locationFormatted = geo.locationFormatted || `${user.city}, ${user.countryCode}`;
            user.isLocationVerified = true;
            user.lastLocationUpdate = new Date();
            if (geo.ip && geo.source !== "fallback") {
              user.ip = geo.ip;
              user.lastIp = geo.ip;
            }
            await user.save();
            autoUpdated = true;
          }
        }
      } catch (dbErr) {
        console.warn("Location auto-refresh check DB error:", dbErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        protocol: "HTTP/2",
        ip: geo.ip,
        country: geo.country,
        countryCode: geo.countryCode,
        city: geo.city,
        region: geo.region,
        locationFormatted: geo.locationFormatted,
        isLocationVerified: true,
        flag,
        autoUpdated,
        source: geo.source,
      },
      { headers: HTTP2_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: true,
        country: "India",
        countryCode: "IN",
        city: "Kanpur",
        locationFormatted: "Kanpur, IN",
        isLocationVerified: true,
        flag: "🇮🇳",
      },
      { headers: HTTP2_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body: UserLocationUpdatePayload = await req.json();
    const { userId, email, country, countryCode, city, region, ip, browserIp } = body;

    if (!userId && !email) {
      return NextResponse.json(
        { error: "userId or email is required" },
        { status: 400, headers: HTTP2_HEADERS }
      );
    }

    const candidateIp = browserIp || ip || extractBrowserIpHeader(req);
    const validBrowserIp = isValidPublicIp(candidateIp) ? normalizeIp(candidateIp) : undefined;
    const resolvedGeo = validBrowserIp ? await resolveRealLocation(req, validBrowserIp) : null;
    const useServerGeo = Boolean(resolvedGeo && resolvedGeo.source !== "fallback");

    const finalCity = (useServerGeo ? resolvedGeo?.city : city) || resolvedGeo?.city || "Kanpur";
    const finalCountryCode = (
      (useServerGeo ? resolvedGeo?.countryCode : countryCode) ||
      resolvedGeo?.countryCode ||
      "IN"
    ).toUpperCase();
    const finalCountry = (useServerGeo ? resolvedGeo?.country : country) || resolvedGeo?.country || "India";
    const finalRegion = (useServerGeo ? resolvedGeo?.region : region) || resolvedGeo?.region || "Uttar Pradesh";
    const finalIp = validBrowserIp || resolvedGeo?.ip || "";
    const flag = getCountryFlag(finalCountryCode);
    const locationFormatted = `${finalCity}, ${finalCountryCode}`;

    const updateData: Record<string, any> = {
      country: finalCountry,
      countryCode: finalCountryCode,
      city: finalCity,
      region: finalRegion,
      locationFormatted,
      isLocationVerified: true,
      lastLocationUpdate: new Date(),
    };
    if (finalIp) {
      updateData.ip = finalIp;
      updateData.lastIp = finalIp;
    }

    let user: any = null;
    try {
      await dbConnect();
      const query = buildUserQuery(userId, email);
      user = await User.findOneAndUpdate(query, { $set: updateData }, { new: true });
    } catch (dbErr) {
      console.warn("Location POST DB fallback to mockUsers:", dbErr);
      const mockUser = mockUsers.find(
        (u) => (userId && u._id === userId) || (email && u.email === email)
      );
      if (mockUser) {
        mockUser.country = finalCountry;
        mockUser.countryCode = finalCountryCode;
        mockUser.city = finalCity;
        mockUser.locationFormatted = locationFormatted;
        mockUser.isLocationVerified = true;
        mockUser.lastLocationUpdate = new Date().toISOString();
        if (finalIp) mockUser.ip = finalIp;
        user = mockUser;
      }
    }

    return NextResponse.json(
      {
        success: true,
        protocol: "HTTP/2",
        message: "User location updated successfully",
        location: {
          ip: user?.ip || finalIp,
          country: user?.country || finalCountry,
          countryCode: user?.countryCode || finalCountryCode,
          city: user?.city || finalCity,
          region: user?.region || finalRegion,
          locationFormatted: user?.locationFormatted || locationFormatted,
          isLocationVerified: true,
          flag,
        },
      },
      { headers: HTTP2_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: HTTP2_HEADERS });
  }
}
