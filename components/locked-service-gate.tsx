"use client"

import { useNav } from "@/hooks/use-nav"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Lock, Clock, ShieldCheck, ArrowLeft, Brain, Film, Search } from "lucide-react"

interface LockedServiceGateProps {
  serviceName: string
  serviceCode: "manim" | "brave-search"
  accent?: "cyan" | "orange"
}

export function LockedServiceGate({
  serviceName,
  serviceCode,
  accent = "cyan",
}: LockedServiceGateProps) {
  const { setStep } = useNav()

  const isCyan = accent === "cyan"
  const ServiceIcon = serviceCode === "manim" ? Film : Search

  return (
    <div className="container mx-auto px-4 py-12 max-w-2xl">
      <Card
        className={`border-2 shadow-2xl bg-card/95 backdrop-blur-md ${
          isCyan ? "border-cyan-500/30" : "border-orange-500/30"
        }`}
      >
        <CardHeader className="text-center space-y-4 pb-4">
          <div className="flex items-center justify-center gap-3">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
                isCyan
                  ? "bg-cyan-500/15 border-cyan-500/30 text-cyan-400"
                  : "bg-orange-500/15 border-orange-500/30 text-orange-400"
              }`}
            >
              <ServiceIcon className="w-7 h-7" />
            </div>
            <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Lock className="w-7 h-7" />
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 flex-wrap">
            <Badge className="bg-amber-500/15 text-amber-400 border border-amber-500/30 font-bold">
              <Lock className="w-3 h-3 mr-1" /> Locked for Students
            </Badge>
            <Badge className="bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-bold">
              <Clock className="w-3 h-3 mr-1" /> Coming Soon
            </Badge>
            <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold">
              <ShieldCheck className="w-3 h-3 mr-1" /> Admin Only
            </Badge>
          </div>

          <CardTitle className="text-2xl font-black tracking-tight">{serviceName}</CardTitle>
          <CardDescription className="text-sm leading-relaxed max-w-lg mx-auto">
            This service is currently not active for student accounts and is pending upcoming release.
            Right now, access is restricted to Administrators only while final checks are completed.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          <div className="rounded-xl border border-border/60 bg-muted/30 p-4 space-y-2 text-xs text-muted-foreground">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">Service Status</span>
              <span className="font-bold text-amber-400">Pending • Available Soon</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">Current Access</span>
              <span className="font-bold text-emerald-400">Admin Only</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <Button
              variant="outline"
              className="flex-1 gap-2 font-bold"
              onClick={() => setStep("upload")}
            >
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </Button>
            <Button
              className="flex-1 gap-2 font-bold bg-indigo-600 hover:bg-indigo-700 text-white"
              onClick={() => setStep("lab")}
            >
              <Brain className="w-4 h-4" /> Open Active Smart Lab
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
