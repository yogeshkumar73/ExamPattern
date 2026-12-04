"use client"

import React from "react"
import { Button } from "@/components/ui/button"
import { RotateCcw, ShieldAlert } from "lucide-react"

interface Arena3DErrorBoundaryProps {
  children: React.ReactNode
  onReset?: () => void
}

interface Arena3DErrorBoundaryState {
  hasError: boolean
  message: string
}

export class Arena3DErrorBoundary extends React.Component<
  Arena3DErrorBoundaryProps,
  Arena3DErrorBoundaryState
> {
  constructor(props: Arena3DErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, message: "" }
  }

  static getDerivedStateFromError(error: Error): Arena3DErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected 3D Arena rendering exception.",
    }
  }

  componentDidCatch(error: Error) {
    console.error("[Arena3DErrorBoundary] Caught runtime error safely:", error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full min-h-[360px] rounded-2xl border-2 border-rose-500/40 bg-slate-950 p-6 flex flex-col items-center justify-center text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-black text-white">3D Arena Safely Recovered</h3>
            <p className="text-xs text-white/65 max-w-md mt-1">{this.state.message}</p>
          </div>
          <Button
            onClick={() => {
              this.setState({ hasError: false, message: "" })
              this.props.onReset?.()
            }}
            className="bg-cyan-600 hover:bg-cyan-500 text-white font-black text-xs rounded-xl gap-1.5"
          >
            <RotateCcw className="w-4 h-4" /> Reload 3D Arena
          </Button>
        </div>
      )
    }

    return this.props.children
  }
}
