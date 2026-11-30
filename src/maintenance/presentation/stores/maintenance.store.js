import { defineStore } from 'pinia'
import { maintenanceService } from '../../application/maintenance-coordination.js'
import { useFleetStore } from '@/fleet-management/presentation/stores/fleet.store.js'
import { useSessionStore } from '@/identity-access/presentation/stores/session.store.js'
import { UserRole } from '@/identity-access/domain/model/value-objects/user-role.js'

/** Pinia store — Maintenance Management. Wraps MaintenanceCoordination (REST API). */
export const useMaintenanceStore = defineStore('maintenance', {
  state: () => ({
    requests: []
  }),
  getters: {
    byId: (state) => (id) => state.requests.find((r) => r.id === id) ?? null
  },
  actions: {
    async load() {
      const session = useSessionStore()
      const requests = await maintenanceService.listRequests()
      if (session.role === UserRole.MECHANIC) {
        const actorId = session.actorId
        this.requests = actorId ? requests.filter((r) => r.mechanicId === actorId) : []
      } else if (session.role === UserRole.DRIVER) {
        const actorId = session.actorId
        const myVehicleIds = new Set(useFleetStore().vehicles.filter((v) => v.driverId === actorId).map((v) => v.id))
        this.requests = requests.filter((r) => myVehicleIds.has(r.vehicleId))
      } else if (session.scopedOwnerId) {
        const vehicleIds = useFleetStore().vehicleIds
        this.requests = requests.filter((r) => vehicleIds.has(r.vehicleId))
      } else {
        this.requests = requests
      }
    },
    async submitMaintenanceRequest(payload) {
      const request = await maintenanceService.submitMaintenanceRequest(payload)
      await this.load()
      return request
    },
    async registerDiagnosticAndQuote(id, payload) {
      await maintenanceService.registerDiagnosticAndQuote(id, payload)
      await this.load()
    },
    async approveOrRejectBudget(id, approved) {
      await maintenanceService.approveOrRejectBudget(id, approved)
      await this.load()
    },
    // Starting/finishing a repair also changes the vehicle status, so the fleet is reloaded too.
    async updateRepairStatus(id, status) {
      try {
        await maintenanceService.updateRepairStatus(id, status)
      } finally {
        await Promise.all([this.load(), useFleetStore().load()])
      }
    },
    async completeMaintenance(id) {
      try {
        await maintenanceService.completeMaintenance(id)
      } finally {
        await Promise.all([this.load(), useFleetStore().load()])
      }
    },
    async removeRequest(id) {
      await maintenanceService.removeRequest(id)
      await this.load()
    }
  }
})
