"use client"

import { useState, useEffect } from "react"
import dynamic from "next/dynamic"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useNav } from "@/hooks/use-nav"
import { Brain, Trophy, Gamepad2, Users, Star, Lock, Code2, Users2, Swords } from "lucide-react"
function SmartLabTabLoader() {
  return (
    <div className="py-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
      <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      <span className="text-xs font-bold tracking-wide">Loading Smart Lab tool...</span>
    </div>
  )
}

const LabGames = dynamic(
  () => import("@/components/lab-games").then((m) => m.LabGames),
  { loading: () => <SmartLabTabLoader /> }
)
const CodingLabWorkspace = dynamic(
  () => import("@/components/coding-lab-workspace").then((m) => m.CodingLabWorkspace),
  { loading: () => <SmartLabTabLoader /> }
)
const InterviewPrepWorkspace = dynamic(
  () => import("@/components/interview-prep-workspace").then((m) => m.InterviewPrepWorkspace),
  { loading: () => <SmartLabTabLoader /> }
)
const BattleArena = dynamic(
  () => import("@/components/battle-arena/battle-arena").then((m) => m.BattleArena),
  { loading: () => <SmartLabTabLoader /> }
)
const ArenaChat = dynamic(
  () => import("@/components/battle-arena/arena-chat").then((m) => m.ArenaChat),
  { loading: () => <SmartLabTabLoader /> }
)

export function SmartLab() {
  const { isRegistered } = useNav()
  
  const [userId, setUserId] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [isLabApproved, setIsLabApproved] = useState(false)
  const [isBlocked, setIsBlocked] = useState(false)
  const [points, setPoints] = useState(0)
  const [rank, setRank] = useState("Bronze")
  const [isSeeding, setIsSeeding] = useState(false)
  const [user, setUser] = useState<any>(null)

  useEffect(() => {
    const saved = localStorage.getItem("aura_session")
    if (saved) {
      const session = JSON.parse(saved)
      if (session?.user?.email) {
        setUserId(session.user.id)
        setUserEmail(session.user.email)
        setUser(session.user)

        // Fetch current live approval and status from server
        fetch(`/api/profile?email=${session.user.email}`)
          .then(res => res.json())
          .then(data => {
            if (data.user) {
              setIsLabApproved(data.user.isLabApproved || false)
              setIsBlocked(data.user.status === "Inactive")
              if (data.user.points !== undefined) {
                setPoints(data.user.points)
                updateRank(data.user.points)
              }
            }
          })
          .catch(err => {
            console.warn("Could not fetch profile from server, using local fallback:", err)
            const localPoints = localStorage.getItem(`points_${session.user.id}`)
            if (localPoints) {
              const p = parseInt(localPoints)
              setPoints(p)
              updateRank(p)
            }
          })
      }
    }
  }, [])

  const updateRank = (p: number) => {
    if (p >= 1000) setRank("Platinum")
    else if (p >= 500) setRank("Gold")
    else if (p >= 200) setRank("Silver")
    else setRank("Bronze")
  }

  const updatePoints = async (delta: number) => {
    let computedPoints = 0
    setPoints((prev) => {
      computedPoints = Math.max(0, prev + delta)
      updateRank(computedPoints)
      if (userId) {
        localStorage.setItem(`points_${userId}`, computedPoints.toString())
      }
      return computedPoints
    })

    if (userId) {
      // Attempt to save to backend
      try {
        await fetch("/api/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, email: userEmail, points: computedPoints })
        })
      } catch (e) {
        console.warn("Failed to update points on server, saved locally:", e)
      }
    }
  }

  const handleSeedDatabase = async () => {
    try {
      setIsSeeding(true)
      const res = await fetch("/api/seed", { method: "POST" })
      const data = await res.json()
      if (res.ok && data.success) {
        alert("500+ questions loaded into the battle arena across all modes and levels!")
        window.location.reload()
      } else {
        throw new Error(data.message || "Failed seeding")
      }
    } catch (err: any) {
      alert(`Seeding failed: ${err.message}`)
    } finally {
      setIsSeeding(false)
    }
  }

  if (isBlocked) {
    return (
      <div className="flex flex-col items-center justify-center py-32 space-y-6">
        <Lock className="w-20 h-20 text-destructive animate-bounce" />
        <h2 className="text-3xl font-black">ACCOUNT DEACTIVATED</h2>
        <p className="text-muted-foreground font-bold">Your student profile has been locked by the administrator. Contact support.</p>
      </div>
    )
  }

  if (!isRegistered || !isLabApproved) {
    return (
      <div className="flex flex-col items-center justify-center py-32 space-y-6 max-w-md mx-auto text-center animate-in zoom-in duration-500">
        <Lock className="w-20 h-20 text-indigo-500 animate-pulse" />
        <h2 className="text-3xl font-black">LAB ACCESS RESTRICTED</h2>
        <p className="text-muted-foreground font-bold leading-relaxed">
          Your ID is pending Admin Approval for Smart Lab access.
        </p>
        
        <div className="pt-4 w-full space-y-3">
          <p className="text-xs text-muted-foreground">
            Please log in with your verified student account or request approval from the administrator.
          </p>
          <Button 
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.href = "/";
              }
            }} 
            className="w-full h-12 text-sm font-black bg-primary text-primary-foreground rounded-xl shadow-lg hover:scale-101 transition-transform"
          >
            Return to Dashboard
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="container mx-auto py-4 sm:py-8 lg:py-10 px-3 sm:px-5 max-w-7xl overflow-x-hidden animate-in fade-in zoom-in duration-700">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-5 sm:mb-8 gap-3 sm:gap-4 border-b pb-4 sm:pb-6 border-indigo-500/10">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl md:text-3xl lg:text-4xl font-black tracking-tight flex items-center gap-2 sm:gap-3 bg-clip-text text-transparent bg-gradient-to-r from-indigo-500 to-purple-600">
            <Brain className="w-6 h-6 sm:w-8 sm:h-8 lg:w-10 lg:h-10 text-indigo-500 flex-shrink-0" /> 
            <span className="truncate">SMART EXPERIMENT LAB</span>
          </h1>
          <p className="text-muted-foreground font-bold text-xs sm:text-sm mt-1">Coding, Practice, and Activities Room</p>
        </div>
        
        <div className="flex gap-2 sm:gap-3 flex-wrap items-center w-full lg:w-auto">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleSeedDatabase}
            disabled={isSeeding}
            className="h-8 sm:h-9 px-3 sm:px-4 text-xs sm:text-sm font-bold border-indigo-500/20 text-indigo-500 hover:bg-indigo-500/10"
          >
            {isSeeding ? "Seeding..." : "Seed Questions"}
          </Button>
          <Badge className="bg-yellow-500 hover:bg-yellow-600 text-black text-xs sm:text-sm py-1 px-2.5 sm:px-3.5 flex gap-1.5 h-8 sm:h-9 items-center border-none">
            <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current shrink-0" /> {points} PTS
          </Badge>
          <Badge className="bg-gradient-to-r from-amber-200 to-yellow-500 text-black text-xs sm:text-sm py-1 px-2.5 sm:px-3.5 flex gap-1.5 h-8 sm:h-9 items-center border-none">
            <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" /> {rank} TIER
          </Badge>
        </div>
      </div>

      <Tabs defaultValue="coding" className="w-full">
        <TabsList className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 w-full h-auto p-1.5 sm:p-2 gap-1.5 sm:gap-2 mb-5 sm:mb-8 bg-muted/50 rounded-xl sm:rounded-2xl">
          <TabsTrigger value="games" className="rounded-lg sm:rounded-xl font-bold py-2 sm:py-2.5 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
            <Gamepad2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 shrink-0" /> 
            <span>Games &amp; Quizzes</span>
          </TabsTrigger>
          <TabsTrigger value="arena" className="rounded-lg sm:rounded-xl font-bold py-2 sm:py-2.5 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap data-[state=active]:bg-rose-500 data-[state=active]:text-white">
            <Swords className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 shrink-0" /> 
            <span>Battle Arena</span>
          </TabsTrigger>
          <TabsTrigger value="coding" className="rounded-lg sm:rounded-xl font-bold py-2 sm:py-2.5 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap data-[state=active]:bg-blue-500 data-[state=active]:text-white">
            <Code2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 shrink-0" /> 
            <span>Coding Practice</span>
          </TabsTrigger>
          <TabsTrigger value="interview" className="rounded-lg sm:rounded-xl font-bold py-2 sm:py-2.5 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap data-[state=active]:bg-purple-500 data-[state=active]:text-white">
            <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 shrink-0" /> 
            <span>Interview Prep</span>
          </TabsTrigger>
          <TabsTrigger value="community" className="col-span-2 sm:col-span-2 lg:col-span-1 rounded-lg sm:rounded-xl font-bold py-2 sm:py-2.5 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap data-[state=active]:bg-orange-500 data-[state=active]:text-white">
            <Users2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 shrink-0" /> 
            <span>Group Discussion</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="games" className="space-y-6">
          <LabGames 
            points={points} 
            onUpdatePoints={updatePoints} 
            userId={userId} 
            userEmail={userEmail} 
          />
        </TabsContent>

        <TabsContent value="arena" className="space-y-6">
          <BattleArena userId={userId} userEmail={userEmail} />
        </TabsContent>

        <TabsContent value="coding" className="space-y-6">
          <CodingLabWorkspace points={points} onUpdatePoints={updatePoints} />
        </TabsContent>

        <TabsContent value="interview" className="space-y-6">
          <InterviewPrepWorkspace />
        </TabsContent>

        <TabsContent value="community">
          <div className="space-y-4">
            <ArenaChat user={user} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
